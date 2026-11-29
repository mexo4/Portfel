"use client";

import { useSearchParams } from "next/navigation";
import { usePageView } from "@/components/usePageView";
import { useEffect, useMemo, useRef, useState } from "react";
import FormattedNumberInput from "@/components/FormattedNumberInput";
import DividendIncomeDashboard from "@/components/DividendIncomeDashboard";
import IncomeCurrencyAmount from "@/components/IncomeCurrencyAmount";
import UpcomingDividendsPanel from "@/components/UpcomingDividendsPanel";
import PortfolioTargetSelector from "@/components/PortfolioTargetSelector";
import TruncatedText from "@/components/TruncatedText";
import { getBlankDividendNumericInputs } from "@/lib/dividend-input-defaults";
import {
  buildDividendOperation,
  getPortfolioDividends,
} from "@/lib/dividend-engine";
import { buildCashHistory, buildCashOperation, type CashOperationKind } from "@/lib/cash-engine";
import {
  calculateCashBalances,
  getDefaultCashAccountId,
  getDefaultCurrencyAccountId,
  getPortfolioInstrumentId,
} from "@/lib/operation-engine";
import { CashDeclinedError, getLedgerOperations } from "@/lib/cash-mode";
import { convertCurrency, convertFromPln } from "@/lib/pricing";
import { normalizeSymbol } from "@/lib/ticker";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getTodayDateInputValue,
  round,
  toCurrencyCode,
} from "@/lib/utils";
import type {
  CurrencyCode,
  FxRates,
  InvestmentPortfolio,
  PortfolioAccount,
  PortfolioDividend,
  PortfolioInstrument,
  PortfolioOperation,
  QuoteProvider,
} from "@/types/portfolio";

type DividendCashWorkspaceProps = {
  activeView: "dividends" | "cash";
  portfolio: InvestmentPortfolio;
  portfolios?: InvestmentPortfolio[];
  isAggregateMode?: boolean;
  targetPortfolioId?: string;
  onTargetPortfolioChange?: (portfolioId: string) => void;
  entryOnly?: boolean;
  isPortfolioMutationPending?: boolean;
  fxRates: FxRates;
  verifiedFxCurrencies: CurrencyCode[];
  baseCurrency: CurrencyCode;
  onPortfolioChange: (portfolio: InvestmentPortfolio) => void | Promise<void>;
};

type DividendDraft = {
  editingId: string | null;
  instrumentId: string;
  instrumentSearch: string;
  useCustomInstrument: boolean;
  customInstrumentName: string;
  customInstrumentSymbol: string;
  accountId: string;
  newAccountName: string;
  newAccountCurrency: string;
  quantity: number;
  dividendPerShare: number;
  withholdingTax: number;
  domesticTax: number;
  currency: string;
  exchangeRate: number;
  exDividendDate: string;
  recordDate: string;
  paymentDate: string;
  country: string;
  notes: string;
};

type CashDraft = {
  operationType: CashOperationKind;
  accountId: string;
  targetAccountId: string;
  amount: number;
  currency: string;
  date: string;
  notes: string;
};

const CASH_OPERATION_OPTIONS: Array<{
  value: CashOperationKind;
  label: string;
}> = [
  { value: "DEPOSIT", label: "Wpłata" },
  { value: "WITHDRAW", label: "Wypłata" },
  { value: "TRANSFER", label: "Przelew" },
  { value: "INTEREST", label: "Odsetki" },
  { value: "FEE", label: "Prowizja / opłata" },
  { value: "CUSTOM", label: "Korekta gotówki" },
];

const createClientOperationId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const CREATE_DIVIDEND_ACCOUNT_VALUE = "__create_dividend_account__";
const MANUAL_DIVIDEND_PROVIDER: QuoteProvider = "catalog";

const getAccountLabel = (account: PortfolioAccount) =>
  `${account.name} (${account.currency}, ${account.kind})`;

const getInstrumentLabel = (instrument: PortfolioInstrument) =>
  `${instrument.symbol} - ${instrument.name}`;

const getDividendAccountCandidates = (accounts: PortfolioAccount[]) =>
  accounts.filter(
    (account) =>
      account.kind === "cash" ||
      account.kind === "currency" ||
      account.kind === "investment"
  );

const getDefaultDividendAccountForCurrency = (
  accounts: PortfolioAccount[],
  currency: string
) => {
  const normalizedCurrency = toCurrencyCode(currency, "PLN");
  const candidates = getDividendAccountCandidates(accounts);

  return (
    candidates.find(
      (account) =>
        account.currency === normalizedCurrency &&
        (account.kind === "cash" || account.kind === "currency")
    ) ??
    candidates.find((account) => account.currency === normalizedCurrency) ??
    candidates.find((account) => account.kind === "cash" && account.isDefault) ??
    candidates.find((account) => account.kind === "currency" && account.isDefault) ??
    candidates[0] ??
    null
  );
};

const buildManualInstrumentSymbol = (name: string, symbol: string) =>
  normalizeSymbol(symbol || name).replace(/[^A-Z0-9._-]/g, "").slice(0, 18);

const getDefaultDividendDraft = (): DividendDraft => {
  const today = getTodayDateInputValue();
  const blankNumericInputs = getBlankDividendNumericInputs();

  return {
    editingId: null,
    // A new dividend must never silently target the first portfolio
    // instrument or account. Selecting both is an explicit user action.
    instrumentId: "",
    instrumentSearch: "",
    useCustomInstrument: false,
    customInstrumentName: "",
    customInstrumentSymbol: "",
    accountId: "",
    newAccountName: "",
    newAccountCurrency: "PLN",
    // These are intentionally blank in the UI (numeric zero) until the user
    // confirms the values.  A default instrument must not silently become a
    // default number of shares or an FX rate.
    quantity: blankNumericInputs.quantity,
    dividendPerShare: 0,
    withholdingTax: 0,
    domesticTax: 0,
    currency: "PLN",
    exchangeRate: blankNumericInputs.exchangeRate,
    exDividendDate: today,
    recordDate: today,
    paymentDate: today,
    country: "PL",
    notes: "",
  };
};

const getDefaultCashDraft = (portfolio: InvestmentPortfolio): CashDraft => {
  const account =
    portfolio.accounts?.find((item) => item.kind === "cash") ??
    portfolio.accounts?.find((item) => item.kind === "currency") ??
    portfolio.accounts?.[0];

  return {
    operationType: "DEPOSIT",
    accountId: account?.id ?? "",
    targetAccountId: "",
    amount: 0,
    currency: account?.currency ?? "PLN",
    date: getTodayDateInputValue(),
    notes: "",
  };
};

export default function DividendCashWorkspace({
  activeView,
  portfolio: initialPortfolio,
  portfolios = [initialPortfolio],
  isAggregateMode = false,
  targetPortfolioId = "",
  onTargetPortfolioChange,
  entryOnly = false,
  isPortfolioMutationPending = false,
  fxRates,
  verifiedFxCurrencies,
  baseCurrency,
  onPortfolioChange,
}: DividendCashWorkspaceProps) {
  const selectedTargetPortfolio = isAggregateMode
    ? portfolios.find((item) => item.id === targetPortfolioId) ?? null
    : initialPortfolio;
  const portfolio = useMemo(
    () => selectedTargetPortfolio ?? (isAggregateMode
      ? {
          ...initialPortfolio,
          id: "",
          accounts: [],
          instruments: [],
          operations: [],
          assets: [],
          sales: [],
          realizedAdjustments: [],
        }
      : initialPortfolio),
    [initialPortfolio, isAggregateMode, selectedTargetPortfolio]
  );
  const [dividendDraft, setDividendDraft] = useState(() => getDefaultDividendDraft());
  const [cashDraft, setCashDraft] = useState(() => getDefaultCashDraft(portfolio));
  const [dividendHistoryQuery, setDividendHistoryQuery] = useState("");
  const [dividendHistoryCurrency, setDividendHistoryCurrency] = useState("ALL");
  const [dividendHistoryStartDate, setDividendHistoryStartDate] = useState("");
  const [dividendHistoryEndDate, setDividendHistoryEndDate] = useState("");
  const [dividendHistorySort, setDividendHistorySort] = useState<"date-desc" | "date-asc" | "amount-desc">("date-desc");
  const [dividendHistoryLimit, setDividendHistoryLimit] = useState(50);
  const [dividendError, setDividendError] = useState<string | null>(null);
  const [dividendSuccess, setDividendSuccess] = useState<string | null>(null);
  const [cashError, setCashError] = useState<string | null>(null);
  const [isSavingDividend, setIsSavingDividend] = useState(false);
  const [isSavingCash, setIsSavingCash] = useState(false);
  const dividendInstrumentRef = useRef<HTMLInputElement | null>(null);
  const dividendCustomNameRef = useRef<HTMLInputElement | null>(null);
  const dividendAccountRef = useRef<HTMLSelectElement | null>(null);
  const dividendQuantityRef = useRef<HTMLInputElement | null>(null);
  const dividendPerShareRef = useRef<HTMLInputElement | null>(null);
  const dividendPaymentDateRef = useRef<HTMLInputElement | null>(null);
  const cashAccountRef = useRef<HTMLSelectElement | null>(null);
  const cashAmountRef = useRef<HTMLInputElement | null>(null);
  const cashDateRef = useRef<HTMLInputElement | null>(null);

  const accounts = portfolio.accounts ?? [];
  const dividendAccounts = getDividendAccountCandidates(accounts);
  const cashAccounts = accounts.filter(
    (account) =>
      account.kind === "cash" ||
      account.kind === "currency" ||
      account.kind === "investment"
  );
  const portfolioInstruments = portfolio.instruments ?? [];
  const instruments = portfolioInstruments.filter(
    (instrument) => instrument.type !== "CASH"
  );
  const changeAggregateDividendTarget = (nextId: string) => {
    if (!isAggregateMode || !onTargetPortfolioChange) return;
    const nextPortfolio = portfolios.find((item) => item.id === nextId) ?? null;
    const nextInstruments = (nextPortfolio?.instruments ?? []).filter(
      (instrument) => instrument.type !== "CASH" && instrument.portfolioId === nextId
    );
    const nextAccounts = getDividendAccountCandidates(nextPortfolio?.accounts ?? []).filter(
      (account) => account.portfolioId === nextId
    );
    const instrumentStillBelongs = dividendDraft.useCustomInstrument ||
      !dividendDraft.instrumentId ||
      nextInstruments.some((instrument) => instrument.id === dividendDraft.instrumentId);
    const accountStillBelongs = dividendDraft.accountId === CREATE_DIVIDEND_ACCOUNT_VALUE ||
      !dividendDraft.accountId ||
      nextAccounts.some((account) => account.id === dividendDraft.accountId);
    const clearedInstrument = !instrumentStillBelongs;
    const clearedAccount = !accountStillBelongs;

    onTargetPortfolioChange(nextId);
    setDividendDraft((current) => ({
      ...current,
      editingId: null,
      instrumentId: instrumentStillBelongs ? current.instrumentId : "",
      accountId: accountStillBelongs ? current.accountId : "",
    }));
    if (clearedInstrument || clearedAccount) {
      setDividendError("Portfel docelowy zmieniono. Wyczyściłem tylko instrument lub konto, które do niego nie należą; pozostałe dane formularza zachowałem.");
      setDividendSuccess(null);
    } else {
      setDividendError(null);
      setDividendSuccess(null);
    }
  };
  const dividendInstrumentQuery = dividendDraft.instrumentSearch.trim().toLowerCase();
  const filteredDividendInstruments = dividendInstrumentQuery
    ? instruments.filter((instrument) =>
        `${instrument.symbol} ${instrument.name}`
          .toLowerCase()
          .includes(dividendInstrumentQuery)
      )
    : instruments;
  const dividends = useMemo(
    () => getPortfolioDividends(portfolio, fxRates),
    [fxRates, portfolio]
  );
  const dividendHistoryCurrencies = useMemo(
    () => Array.from(new Set(dividends.map((dividend) => dividend.currency))).sort(),
    [dividends]
  );
  const filteredDividendHistory = useMemo(() => {
    const query = dividendHistoryQuery.trim().toLocaleLowerCase("pl-PL");
    if (dividendHistoryStartDate && dividendHistoryEndDate && dividendHistoryStartDate > dividendHistoryEndDate) return [];
    return dividends
      .filter((dividend) => dividendHistoryCurrency === "ALL" || dividend.currency === dividendHistoryCurrency)
      .filter((dividend) => !dividendHistoryStartDate || dividend.paymentDate >= dividendHistoryStartDate)
      .filter((dividend) => !dividendHistoryEndDate || dividend.paymentDate <= dividendHistoryEndDate)
      .filter((dividend) => !query || `${dividend.symbol} ${dividend.instrumentName} ${dividend.accountName}`.toLocaleLowerCase("pl-PL").includes(query))
      .sort((left, right) => dividendHistorySort === "amount-desc"
        ? right.netAmountPln - left.netAmountPln
        : dividendHistorySort === "date-asc"
          ? left.paymentDate.localeCompare(right.paymentDate)
          : right.paymentDate.localeCompare(left.paymentDate));
  }, [dividendHistoryCurrency, dividendHistoryEndDate, dividendHistoryQuery, dividendHistorySort, dividendHistoryStartDate, dividends]);
  const cashBalances = useMemo(
    () => calculateCashBalances(getLedgerOperations(portfolio), portfolio.accounts ?? []),
    [portfolio.accounts, portfolio.operations]
  );
  const cashHistory = useMemo(() => buildCashHistory(portfolio), [portfolio]);
  const selectedDividendInstrument =
    instruments.find((instrument) => instrument.id === dividendDraft.instrumentId) ?? null;
  const selectedDividendCurrency = toCurrencyCode(
    dividendDraft.currency,
    selectedDividendInstrument?.marketCurrency ?? "PLN"
  );
  const dividendGross = round(dividendDraft.quantity * dividendDraft.dividendPerShare, 6);
  const dividendNet = round(
    dividendGross - dividendDraft.withholdingTax - dividendDraft.domesticTax,
    6
  );
  const dividendGrossPln = round(
    dividendGross * (selectedDividendCurrency === "PLN" ? 1 : dividendDraft.exchangeRate)
  );
  const dividendNetPln = round(
    dividendNet * (selectedDividendCurrency === "PLN" ? 1 : dividendDraft.exchangeRate)
  );

  const replaceOperations = (operations: PortfolioOperation[]) => {
    return onPortfolioChange({
      ...portfolio,
      operations,
      updatedAt: new Date().toISOString(),
    });
  };

  const replacePortfolioCore = ({
    accounts: nextAccounts = accounts,
    instruments: nextInstruments = instruments,
    operations,
  }: {
    accounts?: PortfolioAccount[];
    instruments?: PortfolioInstrument[];
    operations: PortfolioOperation[];
  }) => {
    return onPortfolioChange({
      ...portfolio,
      accounts: nextAccounts,
      instruments: nextInstruments,
      operations,
      updatedAt: new Date().toISOString(),
    });
  };

  // "Dodaj dywidendę" on a Pozycje row: the form opens with that instrument already chosen.
  const searchParams = useSearchParams();
  // On the dividend page each function has a tab; the entry form of the combined view is one of them.
  const { view: dividendView, openView: openDividendView } = usePageView("dividends");
  const showsEntry = entryOnly || dividendView === "dodaj";
  const showsHistory = !entryOnly && dividendView === "historia";
  const requestedLotId = activeView === "dividends" ? searchParams.get("walor") : null;
  const requestedTargetId = searchParams.get("cel");
  const targetRequestRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedLotId || !isAggregateMode || !requestedTargetId || targetRequestRef.current === requestedLotId) return;
    targetRequestRef.current = requestedLotId;
    onTargetPortfolioChange?.(requestedTargetId);
  }, [isAggregateMode, onTargetPortfolioChange, requestedLotId, requestedTargetId]);
  const [prefilledLotId, setPrefilledLotId] = useState<string | null>(null);
  const requestedLot = requestedLotId ? portfolio.assets.find((asset) => asset.id === requestedLotId) : undefined;
  const requestedInstrument = requestedLot
    ? instruments.find((item) => item.assetKind === requestedLot.kind && normalizeSymbol(item.symbol) === normalizeSymbol(requestedLot.symbol))
    : undefined;
  useEffect(() => {
    if (!prefilledLotId) return;
    // After the navigation has scrolled the new page to the top.
    const timeoutId = window.setTimeout(() => {
      dividendQuantityRef.current?.scrollIntoView({ block: "center" });
      dividendQuantityRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timeoutId);
  }, [prefilledLotId]);

  const resetDividendDraft = () => {
    setDividendDraft(getDefaultDividendDraft());
    setDividendError(null);
    setDividendSuccess(null);
  };

  const handleDividendInstrumentChange = (instrumentId: string) => {
    const instrument = instruments.find((item) => item.id === instrumentId) ?? null;
    const currency = instrument?.marketCurrency ?? "PLN";
    const account = getDefaultDividendAccountForCurrency(accounts, currency);

    setDividendDraft((currentDraft) => ({
      ...currentDraft,
      instrumentId,
      useCustomInstrument: false,
      quantity: 0,
      currency,
      exchangeRate: 0,
      accountId: account?.id ?? currentDraft.accountId,
      newAccountCurrency: currency,
      country: currency === "PLN" ? "PL" : currentDraft.country,
    }));
    setDividendError(null);
  };

  if (requestedInstrument && requestedLotId && prefilledLotId !== requestedLotId) {
    setPrefilledLotId(requestedLotId);
    handleDividendInstrumentChange(requestedInstrument.id);
  }

  const handleDividendCurrencyChange = (value: string) => {
    const currency = toCurrencyCode(value, "PLN");
    const account = getDefaultDividendAccountForCurrency(accounts, currency);

    setDividendDraft((currentDraft) => ({
      ...currentDraft,
      currency,
      exchangeRate: 0,
      accountId: account?.currency === currency ? account.id : CREATE_DIVIDEND_ACCOUNT_VALUE,
      newAccountCurrency: currency,
      newAccountName:
        currentDraft.newAccountName || (currency === "PLN" ? "Konto PLN" : `Konto ${currency}`),
      country: currency === "PLN" ? "PL" : currentDraft.country,
    }));
    setDividendError(null);
  };

  const handleToggleCustomInstrument = () => {
    setDividendDraft((currentDraft) => ({
      ...currentDraft,
      useCustomInstrument: !currentDraft.useCustomInstrument,
      instrumentId: currentDraft.useCustomInstrument ? currentDraft.instrumentId : "",
      quantity: currentDraft.useCustomInstrument ? currentDraft.quantity : 0,
    }));
    setDividendError(null);
  };

  const editDividend = (dividend: PortfolioDividend) => {
    if (isPortfolioMutationPending || isSavingDividend || isSavingCash) return;
    setDividendDraft({
      editingId: dividend.operationId,
      instrumentId: dividend.instrumentId,
      instrumentSearch: "",
      useCustomInstrument: false,
      customInstrumentName: "",
      customInstrumentSymbol: "",
      accountId: dividend.accountId,
      newAccountName: "",
      newAccountCurrency: dividend.currency,
      quantity: dividend.quantity,
      dividendPerShare: dividend.dividendPerShare,
      withholdingTax: dividend.withholdingTax,
      domesticTax: dividend.domesticTax,
      currency: dividend.currency,
      exchangeRate: dividend.exchangeRate ?? (dividend.currency === "PLN" ? 1 : 0),
      exDividendDate: dividend.exDividendDate,
      recordDate: dividend.recordDate,
      paymentDate: dividend.paymentDate,
      country: dividend.country,
      notes: dividend.notes,
    });
    setDividendError(null);
    openDividendView("dodaj");
    // The form is on another tab, so it takes focus once that tab has rendered.
    window.setTimeout(() => dividendInstrumentRef.current?.focus(), 120);
  };

  const deleteDividend = (dividend: PortfolioDividend) => {
    if (isPortfolioMutationPending || isSavingDividend || isSavingCash) return;
    replaceOperations(
      (portfolio.operations ?? []).filter(
        (operation) => operation.id !== dividend.operationId
      )
    );
  };

  const getResolvedDividendInstrument = () => {
    if (!dividendDraft.useCustomInstrument) {
      return {
        instrument: instruments.find((item) => item.id === dividendDraft.instrumentId) ?? null,
        instruments: portfolioInstruments,
      };
    }

    const name = dividendDraft.customInstrumentName.trim();
    const symbol = buildManualInstrumentSymbol(name, dividendDraft.customInstrumentSymbol);

    if (!name || !symbol) {
      return {
        instrument: null,
        instruments: portfolioInstruments,
      };
    }

    const existingInstrument = instruments.find(
      (instrument) => instrument.symbol === symbol
    );

    if (existingInstrument) {
      return {
        instrument: existingInstrument,
        instruments: portfolioInstruments,
      };
    }

    const now = new Date().toISOString();
    const nextInstrument: PortfolioInstrument = {
      id: getPortfolioInstrumentId(portfolio.id, { kind: "stock", symbol }),
      portfolioId: portfolio.id,
      type: "STOCK",
      assetKind: "stock",
      symbol,
      name,
      marketCurrency: selectedDividendCurrency,
      provider: MANUAL_DIVIDEND_PROVIDER,
      metadata: {
        manualDividendInstrument: true,
      },
      createdAt: now,
      updatedAt: now,
    };

    return {
      instrument: nextInstrument,
      instruments: [...portfolioInstruments, nextInstrument],
    };
  };

  const getResolvedDividendAccount = () => {
    if (dividendDraft.accountId !== CREATE_DIVIDEND_ACCOUNT_VALUE) {
      return {
        account: dividendAccounts.find((item) => item.id === dividendDraft.accountId) ?? null,
        accounts,
      };
    }

    const now = new Date().toISOString();
    const currency = toCurrencyCode(
      dividendDraft.newAccountCurrency,
      selectedDividendCurrency
    );
    const existingAccount = dividendAccounts.find(
      (account) =>
        account.currency === currency &&
        (account.kind === "cash" || account.kind === "currency")
    );

    if (existingAccount) {
      return {
        account: existingAccount,
        accounts,
      };
    }

    const accountName =
      dividendDraft.newAccountName.trim() ||
      (currency === "PLN" ? "Konto PLN" : `Konto ${currency}`);
    const nextAccount: PortfolioAccount = {
      id:
        currency === "PLN"
          ? getDefaultCashAccountId(portfolio.id, currency)
          : getDefaultCurrencyAccountId(portfolio.id, currency),
      portfolioId: portfolio.id,
      name: accountName.slice(0, 64),
      kind: currency === "PLN" ? "cash" : "currency",
      broker: currency === "PLN" ? "CASH" : "CURRENCY",
      currency,
      isDefault: false,
      metadata: {
        manualDividendAccount: true,
      },
      createdAt: now,
      updatedAt: now,
    };

    return {
      account: nextAccount,
      accounts: [...accounts, nextAccount],
    };
  };

  const saveDividend = async () => {
    if (isSavingDividend || isPortfolioMutationPending) return;
    if (isAggregateMode && (!targetPortfolioId || !selectedTargetPortfolio)) {
      setDividendError("Wybierz portfel docelowy przed zapisaniem dywidendy.");
      return;
    }
    const resolvedInstrument = getResolvedDividendInstrument();
    const instrument = resolvedInstrument.instrument;
    const resolvedAccount = getResolvedDividendAccount();
    const account = resolvedAccount.account;

    if (!instrument) {
      setDividendError(
        dividendDraft.useCustomInstrument
          ? "Podaj nazwę i ticker spółki dla dywidendy."
          : "Wybierz instrument albo dodaj własną nazwę."
      );
      (dividendDraft.useCustomInstrument
        ? dividendCustomNameRef.current
        : dividendInstrumentRef.current
      )?.focus();
      return;
    }

    if (!account) {
      setDividendError("Wybierz konto wpływu albo utwórz nowe konto walutowe.");
      dividendAccountRef.current?.focus();
      return;
    }

    if (account.portfolioId !== portfolio.id || instrument.portfolioId !== portfolio.id) {
      setDividendError("Instrument i konto muszą należeć do aktualnie wybranego portfela.");
      return;
    }

    if (account.currency !== selectedDividendCurrency) {
      setDividendError(
        `Konto wpływu musi być w walucie ${selectedDividendCurrency}. Wybierz zgodne konto albo utwórz nowe.`
      );
      dividendAccountRef.current?.focus();
      return;
    }

    if (dividendDraft.quantity <= 0) {
      setDividendError("Ilość akcji musi być większa od zera.");
      dividendQuantityRef.current?.focus();
      return;
    }

    if (dividendDraft.dividendPerShare <= 0) {
      setDividendError("Dywidenda na akcję musi być większa od zera.");
      dividendPerShareRef.current?.focus();
      return;
    }

    if (!dividendDraft.paymentDate) {
      setDividendError("Podaj datę wypłaty dywidendy.");
      dividendPaymentDateRef.current?.focus();
      return;
    }

    if (dividendNet < 0) {
      setDividendError("Podatki nie mogą być wyższe niż dywidenda brutto.");
      dividendPerShareRef.current?.focus();
      return;
    }

    if (selectedDividendCurrency !== "PLN" && dividendDraft.exchangeRate <= 0) {
      setDividendError("Podaj kurs przewalutowania dla dywidendy walutowej.");
      dividendPerShareRef.current?.focus();
      return;
    }

    const existingOperation = (portfolio.operations ?? []).find(
      (operation) => operation.id === dividendDraft.editingId
    );
    const operation = buildDividendOperation({
      id: dividendDraft.editingId ?? createClientOperationId("dividend"),
      portfolioId: portfolio.id,
      accountId: account.id,
      instrumentId: instrument.id,
      quantity: dividendDraft.quantity,
      dividendPerShare: dividendDraft.dividendPerShare,
      currency: selectedDividendCurrency,
      exchangeRate:
        selectedDividendCurrency === "PLN" ? 1 : dividendDraft.exchangeRate,
      withholdingTax: dividendDraft.withholdingTax,
      domesticTax: dividendDraft.domesticTax,
      exDividendDate: dividendDraft.exDividendDate,
      recordDate: dividendDraft.recordDate,
      paymentDate: dividendDraft.paymentDate,
      country: dividendDraft.country,
      notes: dividendDraft.notes,
      createdAt: existingOperation?.createdAt,
    });
    const nextOperation = {
      ...operation,
      updatedAt: new Date().toISOString(),
    };
    const currentOperations = portfolio.operations ?? [];
    const nextOperations = dividendDraft.editingId
      ? currentOperations.map((item) =>
          item.id === dividendDraft.editingId ? nextOperation : item
        )
      : [...currentOperations, nextOperation];

    setIsSavingDividend(true);
    setDividendError(null);
    try {
      await replacePortfolioCore({
        accounts: resolvedAccount.accounts,
        instruments: resolvedInstrument.instruments,
        operations: nextOperations,
      });
      resetDividendDraft();
      setDividendSuccess(`Dywidenda została zapisana w portfelu „${portfolio.name}”.`);
    } catch {
      setDividendError("Nie udało się zapisać dywidendy. Dane formularza pozostały zachowane.");
    } finally {
      setIsSavingDividend(false);
    }
  };

  const saveCashOperation = async () => {
    if (isSavingCash || isPortfolioMutationPending) return;
    const account = cashAccounts.find((item) => item.id === cashDraft.accountId);
    const targetAccount = cashAccounts.find(
      (item) => item.id === cashDraft.targetAccountId
    );

    if (!account) {
      setCashError("Wybierz konto gotówkowe lub inwestycyjne.");
      cashAccountRef.current?.focus();
      return;
    }

    if (account.portfolioId !== portfolio.id) {
      setCashError("Konto źródłowe nie należy do aktualnie wybranego portfela.");
      return;
    }

    if (cashDraft.operationType === "TRANSFER" && !targetAccount) {
      setCashError("Wybierz konto docelowe przelewu.");
      cashAccountRef.current?.focus();
      return;
    }

    if (targetAccount && targetAccount.portfolioId !== portfolio.id) {
      setCashError("Konto docelowe nie należy do aktualnie wybranego portfela.");
      return;
    }

    if (cashDraft.amount <= 0) {
      setCashError("Kwota operacji gotówkowej musi być większa od zera.");
      cashAmountRef.current?.focus();
      return;
    }

    if (!cashDraft.date) {
      setCashError("Podaj datę operacji gotówkowej.");
      cashDateRef.current?.focus();
      return;
    }

    const operation = buildCashOperation({
      id: createClientOperationId("cash"),
      portfolioId: portfolio.id,
      accountId: account.id,
      targetAccountId:
        cashDraft.operationType === "TRANSFER" ? targetAccount?.id : undefined,
      operationType: cashDraft.operationType,
      amount: cashDraft.amount,
      currency: toCurrencyCode(cashDraft.currency, account.currency),
      date: cashDraft.date,
      notes: cashDraft.notes,
    });

    setIsSavingCash(true);
    setCashError(null);
    try {
      await replaceOperations([...(portfolio.operations ?? []), operation]);
      setCashDraft(getDefaultCashDraft(portfolio));
    } catch (error) {
      setCashError(error instanceof CashDeclinedError ? error.message : "Nie udało się zapisać operacji gotówkowej. Dane formularza pozostały zachowane.");
    } finally {
      setIsSavingCash(false);
    }
  };

  return (
    <>
      {!entryOnly && activeView === "dividends" && dividendView === "dochod" ? <DividendIncomeDashboard
        dividends={dividends}
        portfolios={[portfolio]}
        fxRates={fxRates}
        verifiedFxCurrencies={verifiedFxCurrencies}
        currency={baseCurrency}
        mode="single"
      /> : null}
      {!entryOnly && !isAggregateMode && activeView === "dividends" && dividendView === "nadchodzace" ? <UpcomingDividendsPanel key={`upcoming:${portfolio.id}`} portfolioId={portfolio.id} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedFxCurrencies={verifiedFxCurrencies} /> : null}

      {activeView === "dividends" && (showsEntry || showsHistory) ? (
        <section className={entryOnly ? "sprint-two-grid dividend-workspace-grid dividend-entry-only-grid" : "sprint-two-grid dividend-workspace-grid"}>
          {showsEntry ? <article className="panel sprint-wide-panel dividend-entry-panel">
            <div className="sprint-panel-head">
              <div>
                <p className="eyebrow">Dywidendy</p>
                <h2 className="section-title">
                  {dividendDraft.editingId ? "Edytuj dywidendę" : "Dodaj dywidendę"}
                </h2>
              </div>
              <span className="tag">{dividends.length} wypłat</span>
            </div>

            <div className="sprint-form-grid dividend-form-grid mt-6">
              <label className="field">
                <span>Szukaj instrumentu</span>
                <input
                  ref={dividendInstrumentRef}
                  value={dividendDraft.instrumentSearch}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      instrumentSearch: event.target.value,
                    }))
                  }
                  placeholder="Apple, Microsoft, Orlen..."
                />
              </label>

              <label className="field">
                <span>Instrument z portfela</span>
                <select
                  value={dividendDraft.instrumentId}
                  disabled={dividendDraft.useCustomInstrument}
                  onChange={(event) => handleDividendInstrumentChange(event.target.value)}
                >
                  <option value="">Wybierz instrument</option>
                  {filteredDividendInstruments.map((instrument) => (
                    <option key={instrument.id} value={instrument.id}>
                      {getInstrumentLabel(instrument)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Konto wpływu</span>
                <select
                  ref={dividendAccountRef}
                  value={dividendDraft.accountId}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      accountId: event.target.value,
                    }))
                  }
                >
                  <option value="">Wybierz konto</option>
                  {dividendAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {getAccountLabel(account)}
                    </option>
                  ))}
                  <option value={CREATE_DIVIDEND_ACCOUNT_VALUE}>
                    Utwórz konto {selectedDividendCurrency}
                  </option>
                </select>
              </label>

              <div className="field">
                <span>Własna spółka</span>
                <button
                  className="ghost-button dividend-inline-button"
                  type="button"
                  onClick={handleToggleCustomInstrument}
                >
                  {dividendDraft.useCustomInstrument
                    ? "Wybierz z listy"
                    : "Nie ma na liście? Dodaj własną nazwę."}
                </button>
              </div>

              {dividendDraft.useCustomInstrument ? (
                <>
                  <label className="field">
                    <span>Nazwa spółki</span>
                    <input
                      ref={dividendCustomNameRef}
                      value={dividendDraft.customInstrumentName}
                      onChange={(event) =>
                        setDividendDraft((currentDraft) => ({
                          ...currentDraft,
                          customInstrumentName: event.target.value,
                        }))
                      }
                      placeholder="np. Coca-Cola"
                    />
                  </label>

                  <label className="field">
                    <span>Ticker</span>
                    <input
                      value={dividendDraft.customInstrumentSymbol}
                      onChange={(event) =>
                        setDividendDraft((currentDraft) => ({
                          ...currentDraft,
                          customInstrumentSymbol: event.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="np. KO"
                    />
                  </label>
                </>
              ) : null}

              {dividendDraft.accountId === CREATE_DIVIDEND_ACCOUNT_VALUE ? (
                <>
                  <label className="field">
                    <span>Nazwa nowego konta</span>
                    <input
                      value={dividendDraft.newAccountName}
                      onChange={(event) =>
                        setDividendDraft((currentDraft) => ({
                          ...currentDraft,
                          newAccountName: event.target.value,
                        }))
                      }
                      placeholder={`Konto ${selectedDividendCurrency}`}
                    />
                  </label>

                  <label className="field">
                    <span>Waluta nowego konta</span>
                    <input
                      value={dividendDraft.newAccountCurrency}
                      onChange={(event) =>
                        setDividendDraft((currentDraft) => ({
                          ...currentDraft,
                          newAccountCurrency: event.target.value.toUpperCase(),
                        }))
                      }
                    />
                  </label>
                </>
              ) : null}

              <FormattedNumberInput
                label="Ilość akcji"
                value={dividendDraft.quantity}
                min={0}
                inputRef={dividendQuantityRef}
                onChange={(value) =>
                  setDividendDraft((currentDraft) => ({
                    ...currentDraft,
                    quantity: value,
                  }))
                }
              />

              <FormattedNumberInput
                label={`Dywidenda na akcję (${selectedDividendCurrency})`}
                value={dividendDraft.dividendPerShare}
                min={0}
                inputRef={dividendPerShareRef}
                onChange={(value) =>
                  setDividendDraft((currentDraft) => ({
                    ...currentDraft,
                    dividendPerShare: value,
                  }))
                }
              />

              <FormattedNumberInput
                label={`Podatek u źródła (${selectedDividendCurrency})`}
                value={dividendDraft.withholdingTax}
                min={0}
                onChange={(value) =>
                  setDividendDraft((currentDraft) => ({
                    ...currentDraft,
                    withholdingTax: value,
                  }))
                }
              />

              <FormattedNumberInput
                label={`Podatek krajowy (${selectedDividendCurrency})`}
                value={dividendDraft.domesticTax}
                min={0}
                onChange={(value) =>
                  setDividendDraft((currentDraft) => ({
                    ...currentDraft,
                    domesticTax: value,
                  }))
                }
              />

              <label className="field">
                <span>Waluta</span>
                <input
                  value={dividendDraft.currency}
                  onChange={(event) => handleDividendCurrencyChange(event.target.value)}
                />
              </label>

              <FormattedNumberInput
                label="Kurs przewalutowania"
                value={dividendDraft.exchangeRate}
                min={0}
                precision={6}
                onChange={(value) =>
                  setDividendDraft((currentDraft) => ({
                    ...currentDraft,
                    exchangeRate: value,
                  }))
                }
              />

              <label className="field">
                <span>Dzień odcięcia (ex-date)</span>
                <input
                  type="date"
                  value={dividendDraft.exDividendDate}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      exDividendDate: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="field">
                <span>Dzień ustalenia prawa</span>
                <input
                  type="date"
                  value={dividendDraft.recordDate}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      recordDate: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="field">
                <span>Dzień wypłaty</span>
                <input
                  ref={dividendPaymentDateRef}
                  type="date"
                  value={dividendDraft.paymentDate}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      paymentDate: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="field">
                <span>Kraj</span>
                <input
                  value={dividendDraft.country}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      country: event.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="PL, US, DE"
                />
              </label>

              <label className="field field-full">
                <span>Notatka</span>
                <input
                  value={dividendDraft.notes}
                  onChange={(event) =>
                    setDividendDraft((currentDraft) => ({
                      ...currentDraft,
                      notes: event.target.value,
                    }))
                  }
                  placeholder="np. kwartalna wypłata"
                />
              </label>
              {isAggregateMode && onTargetPortfolioChange ? (
                <div className="field-full">
                  <PortfolioTargetSelector
                    portfolios={portfolios}
                    value={targetPortfolioId}
                    onChange={changeAggregateDividendTarget}
                    disabled={isPortfolioMutationPending || isSavingDividend}
                    id="dividend-target-portfolio"
                  />
                </div>
              ) : null}
            </div>

            <div className="dividend-preview mt-5">
              <article>
                <span>Brutto</span>
                <strong>{formatCurrency(dividendGross, selectedDividendCurrency)}</strong>
                <small>
                  {formatCurrency(
                    convertFromPln(dividendGrossPln, baseCurrency, fxRates),
                    baseCurrency
                  )}
                </small>
              </article>
              <article>
                <span>Netto</span>
                <strong>{formatCurrency(dividendNet, selectedDividendCurrency)}</strong>
                <small>
                  {formatCurrency(
                    convertFromPln(dividendNetPln, baseCurrency, fxRates),
                    baseCurrency
                  )}
                </small>
              </article>
              <article>
                <span>Podatki</span>
                <strong>
                  {formatCurrency(
                    dividendDraft.withholdingTax + dividendDraft.domesticTax,
                    selectedDividendCurrency
                  )}
                </strong>
                <small>{formatNumber(dividendDraft.quantity)} szt.</small>
              </article>
            </div>

            {dividendError ? (
              <p className="field-note field-note-error mt-4">{dividendError}</p>
            ) : null}
            {dividendSuccess ? (
              <p className="field-note tone-positive mt-4" role="status" aria-live="polite">
                {dividendSuccess}
              </p>
            ) : null}

            <div className="sprint-action-row mt-5">
              <button className="primary-button button-gold" type="button" onClick={() => void saveDividend()} disabled={isSavingDividend || isPortfolioMutationPending || (isAggregateMode && !selectedTargetPortfolio)}>
                {isSavingDividend ? "Zapisywanie…" : isPortfolioMutationPending ? "Zmiana portfela…" : dividendDraft.editingId ? "Zapisz dywidendę" : "Dodaj dywidendę"}
              </button>
              {dividendDraft.editingId ? (
                <button className="ghost-button" type="button" onClick={resetDividendDraft}>
                  Anuluj edycje
                </button>
              ) : null}
            </div>
          </article> : null}

          {showsHistory ? <>
          <article className="panel sprint-wide-panel">
            <div className="sprint-panel-head">
              <div>
                <p className="eyebrow">Historia dywidend</p>
                <h2 className="section-title">Wszystkie wypłaty</h2>
              </div>
              <span className="tag">{filteredDividendHistory.length} wyników</span>
            </div>

            <div className="income-history-filters mt-5" aria-label="Filtry historii dywidend">
              <label className="field income-history-search">
                <span>Szukaj spółki, tickera lub konta</span>
                <input value={dividendHistoryQuery} onChange={(event) => { setDividendHistoryQuery(event.target.value); setDividendHistoryLimit(50); }} placeholder="np. PKO, PZU" />
              </label>
              <label className="field">
                <span>Waluta źródłowa</span>
                <select value={dividendHistoryCurrency} onChange={(event) => { setDividendHistoryCurrency(event.target.value); setDividendHistoryLimit(50); }}>
                  <option value="ALL">Wszystkie waluty</option>
                  {dividendHistoryCurrencies.map((currency) => <option value={currency} key={currency}>{currency}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Sortowanie</span>
                <select value={dividendHistorySort} onChange={(event) => { setDividendHistorySort(event.target.value as typeof dividendHistorySort); setDividendHistoryLimit(50); }}>
                  <option value="date-desc">Najnowsze wypłaty</option>
                  <option value="date-asc">Najstarsze wypłaty</option>
                  <option value="amount-desc">Najwyższa kwota netto</option>
                </select>
              </label>
              <label className="field">
                <span>Wypłata od</span>
                <input type="date" value={dividendHistoryStartDate} onChange={(event) => { setDividendHistoryStartDate(event.target.value); setDividendHistoryLimit(50); }} />
              </label>
              <label className="field">
                <span>Wypłata do</span>
                <input type="date" value={dividendHistoryEndDate} onChange={(event) => { setDividendHistoryEndDate(event.target.value); setDividendHistoryLimit(50); }} />
              </label>
            </div>

            <div className="sprint-table-wrap mt-5 dividend-payments-table-wrap">
              <table className="portfolio-table sprint-table dividend-payments-table">
                <colgroup>
                  <col className="dividend-payments-column-instrument" />
                  <col className="dividend-payments-column-account" />
                  <col className="dividend-payments-column-dates" />
                  <col className="dividend-payments-column-gross" />
                  <col className="dividend-payments-column-taxes" />
                  <col className="dividend-payments-column-net" />
                  <col className="dividend-payments-column-actions" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Instrument</th>
                    <th>Konto</th>
                    <th>Daty</th>
                    <th>Brutto</th>
                    <th>Podatki</th>
                    <th>Netto</th>
                    <th>Akcje</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDividendHistory.slice(0, dividendHistoryLimit).map((dividend) => (
                    <tr key={dividend.id}>
                      <td>
                        <strong>{dividend.symbol}</strong>
                        <TruncatedText
                          as="p"
                          className="table-note"
                          text={dividend.instrumentName}
                        />
                        <span className={dividend.isAutomatic ? "dividend-origin is-automatic" : "dividend-origin"}>
                          {dividend.isAutomatic ? "Dodano automatycznie przez Mexo" : "Dodano ręcznie"}
                        </span>
                      </td>
                      <td>{dividend.accountName}</td>
                      <td>
                        platnosc {formatDate(dividend.paymentDate)}
                        <p className="table-note">
                          ex {formatDate(dividend.exDividendDate)} / record{" "}
                          {formatDate(dividend.recordDate)}
                        </p>
                      </td>
                      <td><IncomeCurrencyAmount amount={dividend.grossAmount} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.grossAmountPln : undefined} /></td>
                      <td>
                        <IncomeCurrencyAmount amount={dividend.withholdingTax + dividend.domesticTax} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.grossAmountPln - dividend.netAmountPln : undefined} />
                      </td>
                      <td>
                        <IncomeCurrencyAmount amount={dividend.netAmount} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.netAmountPln : undefined} />
                      </td>
                      <td>
                        <div className="sprint-inline-actions">
                          <span>{formatNumber(dividend.quantity)} szt.</span>
                          {!dividend.isAutomatic ? (
                            <>
                              <button
                                className="ghost-button"
                                type="button"
                                onClick={() => editDividend(dividend)}
                              >
                                Edytuj
                              </button>
                              <button
                                className="ghost-button admin-danger-button"
                                type="button"
                                onClick={() => deleteDividend(dividend)}
                              >
                                Usuń
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredDividendHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7}>
                        <p className="empty-row">{dividends.length === 0 ? "Brak zapisanych wypłat w tym portfelu." : "Brak wypłat pasujących do filtrów."}</p>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <div className="dividend-payment-cards mt-5">
              {filteredDividendHistory.slice(0, dividendHistoryLimit).map((dividend) => (
                <article className="dividend-payment-card" key={dividend.id}>
                  <div className="dividend-payment-card-head">
                    <span><strong>{dividend.symbol}</strong><TruncatedText as="span" text={dividend.instrumentName} /></span>
                    <IncomeCurrencyAmount amount={dividend.netAmount} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.netAmountPln : undefined} className="dividend-payment-card-amount" />
                  </div>
                  <span className={dividend.isAutomatic ? "dividend-origin is-automatic" : "dividend-origin"}>
                    {dividend.isAutomatic ? "Dodano automatycznie przez Mexo" : "Dodano ręcznie"}
                  </span>
                  <dl>
                    <div><dt>Konto</dt><dd title={dividend.accountName}>{dividend.accountName}</dd></div>
                    <div><dt>Wypłata</dt><dd>{formatDate(dividend.paymentDate)}</dd></div>
                    <div><dt>Brutto</dt><dd><IncomeCurrencyAmount amount={dividend.grossAmount} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.grossAmountPln : undefined} /></dd></div>
                    <div><dt>Podatki</dt><dd><IncomeCurrencyAmount amount={dividend.withholdingTax + dividend.domesticTax} sourceCurrency={dividend.currency} presentationCurrency={baseCurrency} fxRates={fxRates} verifiedCurrencies={verifiedFxCurrencies} amountInPln={dividend.hasReliablePlnAnchor ? dividend.grossAmountPln - dividend.netAmountPln : undefined} /></dd></div>
                  </dl>
                  <div className="sprint-inline-actions">
                    <span>{formatNumber(dividend.quantity)} szt.</span>
                    {!dividend.isAutomatic ? (
                      <>
                        <button className="ghost-button" type="button" onClick={() => editDividend(dividend)}>Edytuj</button>
                        <button className="ghost-button admin-danger-button" type="button" onClick={() => deleteDividend(dividend)}>Usuń</button>
                      </>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
            {filteredDividendHistory.length > dividendHistoryLimit ? <div className="income-history-more"><span>Wyświetlono {Math.min(dividendHistoryLimit, filteredDividendHistory.length)} z {filteredDividendHistory.length}</span><button className="ghost-button" type="button" onClick={() => setDividendHistoryLimit((limit) => limit + 50)}>Pokaż kolejne</button></div> : null}
          </article>
          </> : null}
        </section>
      ) : null}

      {activeView === "cash" ? (
        <section className="sprint-two-grid">
          <article className="panel">
            <div className="sprint-panel-head">
              <div>
                <p className="eyebrow">Gotówka</p>
                <h2 className="section-title">Dodaj operację gotówkową</h2>
              </div>
              <span className="tag">{cashBalances.length} sald</span>
            </div>

            <div className="sprint-form-grid mt-6">
              <label className="field">
                <span>Typ operacji</span>
                <select
                  value={cashDraft.operationType}
                  onChange={(event) =>
                    setCashDraft((currentDraft) => ({
                      ...currentDraft,
                      operationType: event.target.value as CashOperationKind,
                    }))
                  }
                >
                  {CASH_OPERATION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Konto</span>
                <select
                  ref={cashAccountRef}
                  value={cashDraft.accountId}
                  onChange={(event) => {
                    const account = cashAccounts.find(
                      (item) => item.id === event.target.value
                    );
                    setCashDraft((currentDraft) => ({
                      ...currentDraft,
                      accountId: event.target.value,
                      currency: account?.currency ?? currentDraft.currency,
                    }));
                  }}
                >
                  <option value="">Wybierz konto</option>
                  {cashAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {getAccountLabel(account)}
                    </option>
                  ))}
                </select>
              </label>

              {cashDraft.operationType === "TRANSFER" ? (
                <label className="field">
                  <span>Konto docelowe</span>
                  <select
                    value={cashDraft.targetAccountId}
                    onChange={(event) =>
                      setCashDraft((currentDraft) => ({
                        ...currentDraft,
                        targetAccountId: event.target.value,
                      }))
                    }
                  >
                    <option value="">Wybierz konto docelowe</option>
                    {cashAccounts
                      .filter((account) => account.id !== cashDraft.accountId)
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {getAccountLabel(account)}
                        </option>
                      ))}
                  </select>
                </label>
              ) : null}

              <FormattedNumberInput
                label="Kwota"
                value={cashDraft.amount}
                min={0}
                inputRef={cashAmountRef}
                onChange={(value) =>
                  setCashDraft((currentDraft) => ({
                    ...currentDraft,
                    amount: value,
                  }))
                }
              />

              <label className="field">
                <span>Waluta</span>
                <input
                  value={cashDraft.currency}
                  onChange={(event) =>
                    setCashDraft((currentDraft) => ({
                      ...currentDraft,
                      currency: event.target.value.toUpperCase(),
                    }))
                  }
                />
              </label>

              <label className="field">
                <span>Data</span>
                <input
                  ref={cashDateRef}
                  type="date"
                  value={cashDraft.date}
                  onChange={(event) =>
                    setCashDraft((currentDraft) => ({
                      ...currentDraft,
                      date: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="field field-full">
                <span>Notatka</span>
                <input
                  value={cashDraft.notes}
                  onChange={(event) =>
                    setCashDraft((currentDraft) => ({
                      ...currentDraft,
                      notes: event.target.value,
                    }))
                  }
                  placeholder="np. przelew z konta bankowego"
                />
              </label>
            </div>

            {cashError ? (
              <p className="field-note field-note-error mt-4">{cashError}</p>
            ) : null}

            <div className="sprint-action-row mt-5">
              <button className="primary-button" type="button" onClick={() => void saveCashOperation()} disabled={isSavingCash || isPortfolioMutationPending}>
                {isSavingCash ? "Zapisywanie…" : isPortfolioMutationPending ? "Zmiana portfela…" : "Dodaj operację gotówkową"}
              </button>
            </div>
          </article>

          <article className="panel">
            <div className="sprint-panel-head">
              <div>
                <p className="eyebrow">Salda</p>
                <h2 className="section-title">Gotówka wg kont i walut</h2>
              </div>
            </div>

            <div className="cash-balance-list mt-6">
              {cashBalances.map((balance) => {
                const account = accounts.find((item) => item.id === balance.accountId);

                return (
                  <article key={`${balance.accountId}:${balance.currency}`}>
                    <span>{account?.name ?? "Konto"}</span>
                    <strong>{formatCurrency(balance.amount, balance.currency)}</strong>
                    <small>
                      {balance.currency} · {formatCurrency(
                        convertCurrency(balance.amount, balance.currency, baseCurrency, fxRates),
                        baseCurrency
                      )}
                    </small>
                  </article>
                );
              })}
              {cashBalances.length === 0 ? (
                <p className="field-note">Brak operacji gotówkowych.</p>
              ) : null}
            </div>
          </article>

          <article className="panel sprint-wide-panel">
            <div className="sprint-panel-head">
              <div>
                <p className="eyebrow">Historia gotówki</p>
                <h2 className="section-title">Saldo po operacji</h2>
              </div>
              <span className="tag">{cashHistory.length} wpisow</span>
            </div>

            <div className="sprint-table-wrap mt-5">
              <table className="portfolio-table sprint-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Typ</th>
                    <th>Konto</th>
                    <th>Kwota</th>
                    <th>Waluta</th>
                    <th>Saldo po operacji</th>
                    <th>Notatka</th>
                  </tr>
                </thead>
                <tbody>
                  {cashHistory.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatDate(entry.date)}</td>
                      <td>{entry.operationType}</td>
                      <td>{entry.accountName}</td>
                      <td className={entry.amount >= 0 ? "tone-positive" : "tone-negative"}>
                        {formatCurrency(entry.amount, entry.currency)}
                      </td>
                      <td>{entry.currency}</td>
                      <td>{formatCurrency(entry.balanceAfter, entry.currency)}</td>
                      <td>
                        <span className="table-note">{entry.notes || "-"}</span>
                      </td>
                    </tr>
                  ))}
                  {cashHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7}>
                        <p className="empty-row">Brak historii gotówki.</p>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </article>
        </section>
      ) : null}
    </>
  );
}
