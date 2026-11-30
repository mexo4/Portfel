"use client";

import { formatUnitPrice } from "@/lib/cfd";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMemo, useState, type CSSProperties } from "react";
import TruncatedText from "@/components/TruncatedText";
import ManualAssetPriceDialog, {
  getManualAssetPriceUpdatedAt,
  hasManualAssetPrice,
  isManualAssetPriceGroup,
} from "@/components/ManualAssetPriceDialog";
import { KIND_LABELS } from "@/lib/constants";
import { getPortfolioInstrumentClass } from "@/lib/geographic-allocation";
import { getInstrumentClassLabel } from "@/lib/instrument-classification";
import { sortPortfolioAssetGroups } from "@/lib/portfolio-position-sort";
import {
  getAssetLatestUnitPrice,
  getAssetProfitLoss,
  getAssetPurchasePriceCurrency,
  getGroupedPortfolioAssets,
  type PortfolioAssetGroup,
} from "@/lib/pricing";
import { formatCurrency, formatDate, formatDateTime, formatNumber } from "@/lib/utils";
import type {
  AssetTableSortMode,
  CurrencyCode,
  FxRates,
  PortfolioAsset,
} from "@/types/portfolio";
import { formatFixed } from "@/lib/regional-format";

type AssetTableProps = {
  assets: PortfolioAsset[];
  /** A read-only workspace ("Wszystkie portfele") supplies pre-scoped groups
   * so identical tickers from different portfolios are never merged. */
  groups?: PortfolioAssetGroup[];
  fxRates: FxRates;
  baseCurrency: CurrencyCode;
  filter: string;
  sortMode: AssetTableSortMode;
  isRefreshing?: boolean;
  onFilterChange: (value: string) => void;
  onSortModeChange: (mode: AssetTableSortMode) => void;
  onReorderGroups: (nextGroupKeys: string[]) => void;
  onRemove: (assetId: string) => void;
  isReadOnly?: boolean;
  isManualPricePending?: boolean;
  manualPriceError?: string | null;
  onUpdateManualPrice?: (group: PortfolioAssetGroup, price: number, currency: CurrencyCode) => Promise<void>;
  onClearManualPrice?: (group: PortfolioAssetGroup) => Promise<void>;
};

type SortableGroupSectionProps = {
  group: PortfolioAssetGroup;
  fxRates: FxRates;
  baseCurrency: CurrencyCode;
  isExpanded: boolean;
  isManualSortMode: boolean;
  isManualReorderLocked: boolean;
  onToggleGroup: (groupKey: string) => void;
  onRemove: (assetId: string) => void;
  canSetManualPrice: boolean;
  isManualPricePending: boolean;
  onOpenManualPrice: (group: PortfolioAssetGroup) => void;
};

const SORT_OPTIONS: Array<{
  value: AssetTableSortMode;
  label: string;
}> = [
  { value: "manual", label: "Własne ustawienie" },
  { value: "value-desc", label: "Największa wartość" },
  { value: "value-asc", label: "Najmniejsza wartość" },
  { value: "profit-desc", label: "Największy zysk" },
  { value: "loss-asc", label: "Największa strata" },
  { value: "profit-percent-desc", label: "Największy zysk %" },
  { value: "profit-percent-asc", label: "Najmniejszy zysk %" },
  { value: "daily-gain-desc", label: "Największy wynik dzienny" },
  { value: "daily-loss-asc", label: "Najmniejszy wynik dzienny" },
];

const DRAG_HANDLE_DOTS = Array.from({ length: 6 }, (_, index) => index);

const getValueTone = (value: number | undefined) =>
  value === undefined
    ? ""
    : value > 0
      ? "tone-positive"
      : value < 0
        ? "tone-negative"
        : "tone-neutral";

const formatSignedCurrency = (value: number, currency: CurrencyCode) =>
  `${value > 0 ? "+" : ""}${formatCurrency(value, currency)}`;

const formatSignedPercent = (value: number) =>
  `${value > 0 ? "+" : ""}${formatFixed(value, 2)}%`;

const getGroupTypeLabel = (group: PortfolioAssetGroup) => {
  const instrumentClass = getPortfolioInstrumentClass(group);
  const label = instrumentClass === "stock" ? KIND_LABELS.stock : getInstrumentClassLabel(instrumentClass);
  return group.positionDirection === "SHORT" || instrumentClass === "cfd"
    ? `${label} ${group.positionDirection ?? "LONG"}`
    : label;
};

const GroupDragOverlayCard = ({ group }: { group: PortfolioAssetGroup }) => {
  return (
    <article className="drag-overlay-row">
      <div className="drag-overlay-handle" aria-hidden="true">
        <span className="drag-handle-dots">
          {DRAG_HANDLE_DOTS.map((dotIndex) => (
            <span key={`${group.key}-overlay-dot-${dotIndex}`} className="drag-handle-dot" />
          ))}
        </span>
      </div>

      <div className="drag-overlay-copy">
        <TruncatedText as="p" className="table-title" text={group.name} />
        <p className="drag-overlay-meta">{group.symbol}</p>
      </div>

      <div className="drag-overlay-kind">
        <span className="tag">{getGroupTypeLabel(group)}</span>
      </div>
    </article>
  );
};

const DragRowPlaceholder = () => <span className="drag-row-placeholder" aria-hidden="true" />;

const SortableGroupSection = ({
  group,
  fxRates,
  baseCurrency,
  isExpanded,
  isManualSortMode,
  isManualReorderLocked,
  onToggleGroup,
  onRemove,
  canSetManualPrice,
  isManualPricePending,
  onOpenManualPrice,
}: SortableGroupSectionProps) => {
  const canDrag = isManualSortMode && !isManualReorderLocked;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: group.key,
    disabled: !canDrag,
  });

  const currentUnitPriceLabel =
    group.currentUnitPrice !== undefined
      ? formatUnitPrice(group.currentUnitPrice, group.marketCurrency, group)
      : "brak kursu";
  const isCashSettledPosition = group.instrumentType === "CFD" || group.positionDirection === "SHORT";
  const marketValueBaseLabel = group.hasBaseValuation
    ? formatCurrency(isCashSettledPosition ? group.profitLossBase : group.marketValueBase, baseCurrency)
    : group.hasCompleteQuote ? "brak przeliczenia FX" : "brak kursu";
  const isManualPrice = hasManualAssetPrice(group);
  const manualPriceUpdatedAt = isManualPrice ? getManualAssetPriceUpdatedAt(group) : undefined;
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const rowClassName = [
    "portfolio-row",
    isExpanded ? "is-expanded" : "",
    isDragging ? "is-drag-source" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <tbody
      ref={setNodeRef}
      style={style}
      className={isDragging ? "portfolio-group-body is-dragging" : "portfolio-group-body"}
    >
      <tr
        className={rowClassName}
        onClick={() => onToggleGroup(group.key)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) {
            return;
          }

          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggleGroup(group.key);
          }
        }}
        role="button"
        tabIndex={0}
      >
        <td className="portfolio-cell-asset">
          <div className="portfolio-row-main">
            {isManualSortMode ? (
              <button
                type="button"
                className="drag-handle"
                aria-label={`Przeciągnij ${group.name}`}
                disabled={!canDrag}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                {...(canDrag ? { ...attributes, ...listeners } : {})}
              >
                <span className="drag-handle-dots" aria-hidden="true">
                  {DRAG_HANDLE_DOTS.map((dotIndex) => (
                    <span
                      key={`${group.key}-drag-dot-${dotIndex}`}
                      className="drag-handle-dot"
                    />
                  ))}
                </span>
              </button>
            ) : null}

            <div>
              <TruncatedText as="div" className="table-title" text={group.name} />
              <div className="table-note">
                {group.symbol} - {group.lotsCount}{" "}
                {group.lotsCount === 1 ? "zakup" : "zakupy"}
                {group.portfolioName ? ` · ${group.portfolioName}` : ""}
              </div>
            </div>
          </div>
        </td>
        <td className="portfolio-cell-kind">
          {isDragging ? (
            <span className="drag-row-kind">{getGroupTypeLabel(group)}</span>
          ) : (
            getGroupTypeLabel(group)
          )}
        </td>
        <td className="portfolio-cell-quantity">
          {isDragging ? (
            <DragRowPlaceholder />
          ) : (
            <span className="portfolio-number">{formatNumber(group.quantity)}</span>
          )}
        </td>
        <td className="portfolio-cell-average-price">
          {isDragging ? (
            <DragRowPlaceholder />
          ) : (
            <>
              <span className="financial-value portfolio-financial-primary portfolio-number">
                {formatUnitPrice(group.averagePurchasePrice, group.averagePurchasePriceCurrency, group)}
              </span>
              <div className="table-note">
                koszt: <span className="financial-value portfolio-number">{group.hasBaseValuation ? formatCurrency(group.costBasisBase, baseCurrency) : "brak przeliczenia FX"}</span>
              </div>
            </>
          )}
        </td>
        <td className="portfolio-cell-unit-price">
          {isDragging ? (
            <DragRowPlaceholder />
          ) : (
            <>
              <span className="financial-value portfolio-financial-primary portfolio-number">{currentUnitPriceLabel}</span>
              {isManualPrice ? (
                <div className="table-note">
                  Cena ręczna{manualPriceUpdatedAt ? ` · ${formatDateTime(manualPriceUpdatedAt)}` : ""}
                </div>
              ) : null}
              <div className="table-note">{isCashSettledPosition ? "Wynik netto" : "Wartość"}: <span className="financial-value portfolio-number">{marketValueBaseLabel}</span></div>
            </>
          )}
        </td>
        <td
          className={`portfolio-cell-profit-loss ${
            group.hasBaseValuation ? getValueTone(group.profitLossBase) : ""
          }`}
        >
          {isDragging ? (
            <DragRowPlaceholder />
          ) : group.hasBaseValuation ? (
            <span className="financial-value portfolio-number">{formatCurrency(group.profitLossBase, baseCurrency)}</span>
          ) : (
            group.hasCompleteQuote ? "brak przeliczenia FX" : "brak kursu"
          )}
        </td>
        <td
          className={`portfolio-cell-profit-percent ${
            group.hasBaseValuation ? getValueTone(group.profitLossPercent) : ""
          }`}
        >
          {isDragging ? (
            <DragRowPlaceholder />
          ) : group.hasBaseValuation ? (
            <span className="portfolio-number">{formatSignedPercent(group.profitLossPercent)}</span>
          ) : (
            group.hasCompleteQuote ? "brak przeliczenia FX" : "brak kursu"
          )}
        </td>
        <td className={`portfolio-cell-daily-result ${getValueTone(group.dailyChangeBase)}`}>
          {isDragging ? (
            <DragRowPlaceholder />
          ) : group.dailyChangeBase !== undefined ? (
            <span className="financial-value portfolio-number">
              {formatSignedCurrency(group.dailyChangeBase, baseCurrency)}
            </span>
          ) : (
            <span className="portfolio-number tone-neutral" aria-label="Brak danych">—</span>
          )}
        </td>
        <td className={`portfolio-cell-daily-percent ${getValueTone(group.dailyChangePercent)}`}>
          {isDragging ? (
            <DragRowPlaceholder />
          ) : group.dailyChangePercent !== undefined ? (
            <span className="portfolio-number">
              {formatSignedPercent(group.dailyChangePercent)}
            </span>
          ) : (
            <span className="portfolio-number tone-neutral" aria-label="Brak danych">—</span>
          )}
        </td>
        <td className="portfolio-cell-actions">
          {isDragging ? null : (
            <div className="table-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleGroup(group.key);
                }}
              >
                {isExpanded ? "Zwiń" : "Rozwiń"}
              </button>
            </div>
          )}
        </td>
      </tr>

      {isExpanded && !isDragging ? (
        <tr className="portfolio-detail-row">
          <td colSpan={10} className="portfolio-detail-cell">
            <div className="lot-list">
              {canSetManualPrice && isManualAssetPriceGroup(group) ? (
                <div className="lot-card-header">
                  <div>
                    <p className="table-title">Wycena rynkowa</p>
                    <p className="table-note">
                      {isManualPrice ? "Ręczna cena zastępuje automatyczny kurs." : "Uzupełnij brakujący kurs bez zmiany historii transakcji."}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenManualPrice(group);
                    }}
                    disabled={isManualPricePending}
                    aria-label={`${isManualPrice ? "Zmień" : "Ustaw"} cenę ręczną dla ${group.name}`}
                  >
                    {isManualPricePending ? "Zapisywanie…" : isManualPrice ? "Zmień cenę ręczną" : "Ustaw cenę ręcznie"}
                  </button>
                </div>
              ) : null}
              {group.lots.map((lot, index) => {
                const lotProfitLoss = getAssetProfitLoss(lot, fxRates, baseCurrency);
                const latestLotPrice = getAssetLatestUnitPrice(lot);

                return (
                  <article key={lot.id} className="lot-card">
                    <div className="lot-card-header">
                      <div>
                        <p className="table-title">Zakup #{group.lotsCount - index}</p>
                      </div>

                      <button
                        type="button"
                        className="ghost-button admin-danger-button"
                        onClick={() => onRemove(lot.id)}
                      >
                        Usuń zakup
                      </button>
                    </div>

                    <div className="lot-grid">
                      <div>
                        <p className="table-note">Ilość</p>
                        <strong>{formatNumber(lot.quantity)}</strong>
                      </div>
                      <div>
                        <p className="table-note">Cena zakupu</p>
                        <strong>
                          {formatCurrency(
                            lot.purchasePrice,
                            getAssetPurchasePriceCurrency(lot)
                          )}
                        </strong>
                      </div>
                      <div>
                        <p className="table-note">Data zakupu</p>
                        <strong>{formatDate(lot.purchaseDate)}</strong>
                      </div>
                      <div>
                        <p className="table-note">Aktualna cena</p>
                        <strong>
                          {latestLotPrice !== undefined
                            ? formatUnitPrice(latestLotPrice, lot.marketCurrency, lot)
                            : "brak kursu"}
                        </strong>
                      </div>
                      <div>
                        <p className="table-note">Zysk</p>
                        <strong
                          className={
                            group.hasBaseValuation
                              ? lotProfitLoss >= 0
                                ? "tone-positive"
                                : "tone-negative"
                              : ""
                          }
                        >
                          {group.hasBaseValuation
                            ? formatCurrency(lotProfitLoss, baseCurrency)
                            : group.hasCompleteQuote ? "brak przeliczenia FX" : "brak kursu"}
                        </strong>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
};

export default function AssetTable({
  assets,
  groups,
  fxRates,
  baseCurrency,
  filter,
  sortMode,
  onFilterChange,
  onSortModeChange,
  onReorderGroups,
  onRemove,
  isReadOnly = false,
  isManualPricePending = false,
  manualPriceError = null,
  onUpdateManualPrice,
  onClearManualPrice,
}: AssetTableProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [manualPriceGroupKey, setManualPriceGroupKey] = useState<string | null>(null);
  const normalizedFilter = filter.trim().toLowerCase();
  const isManualSortMode = sortMode === "manual";
  const isManualReorderLocked = isManualSortMode && normalizedFilter.length > 0;
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const filteredGroups = useMemo(() => {
    const groupedAssets = (groups ?? getGroupedPortfolioAssets(assets, fxRates, baseCurrency)).filter((group) => {
      if (!normalizedFilter) return true;

      const haystack = [group.name, group.symbol, group.kind].join(" ").toLowerCase();
      return haystack.includes(normalizedFilter);
    });

    return sortPortfolioAssetGroups(groupedAssets, sortMode);
  }, [assets, baseCurrency, fxRates, groups, normalizedFilter, sortMode]);

  const sortableGroupKeys = filteredGroups.map((group) => group.key);
  const activeGroup = activeGroupKey
    ? filteredGroups.find((group) => group.key === activeGroupKey) ?? null
    : null;
  const manualPriceGroup = manualPriceGroupKey
    ? filteredGroups.find((group) => group.key === manualPriceGroupKey) ?? null
    : null;
  const canSetManualPrice = !isReadOnly && Boolean(onUpdateManualPrice && onClearManualPrice);

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((currentGroups) => ({
      ...currentGroups,
      [groupKey]: !currentGroups[groupKey],
    }));
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveGroupKey(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveGroupKey(null);

    if (!isManualSortMode || isManualReorderLocked || !event.over) {
      return;
    }

    const activeKey = String(event.active.id);
    const overKey = String(event.over.id);

    if (activeKey === overKey) {
      return;
    }

    const oldIndex = sortableGroupKeys.indexOf(activeKey);
    const newIndex = sortableGroupKeys.indexOf(overKey);

    if (oldIndex === -1 || newIndex === -1) {
      return;
    }

    onReorderGroups(arrayMove(sortableGroupKeys, oldIndex, newIndex));
  };

  return (
    <section className="panel">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow">Portfel</p>
          <h2 className="section-title">Bieżące pozycje</h2>
        </div>

        <div className="flex flex-col gap-4 md:flex-row md:items-end">
          <label className="field max-w-xs">
            <span>Sortowanie</span>
            <select
              value={sortMode}
              onChange={(event) =>
                onSortModeChange(event.target.value as AssetTableSortMode)
              }
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field max-w-xs">
            <span>Filtruj po nazwie lub tickerze</span>
            <input
              value={filter}
              onChange={(event) => onFilterChange(event.target.value)}
              placeholder="AAPL, KRUK, VWCE..."
            />
          </label>
        </div>
      </div>

      {isManualReorderLocked ? (
        <p className="field-note mt-4">
          Wyczyść filtr, aby zmieniać ręczną kolejność pozycji.
        </p>
      ) : null}

      <div className="mt-6 overflow-x-auto">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => {
            setActiveGroupKey(null);
          }}
        >
          <table className="portfolio-table portfolio-positions-table">
            <colgroup>
              <col className="portfolio-column-asset" />
              <col className="portfolio-column-kind" />
              <col className="portfolio-column-quantity" />
              <col className="portfolio-column-average-price" />
              <col className="portfolio-column-unit-price" />
              <col className="portfolio-column-profit-loss" />
              <col className="portfolio-column-profit-percent" />
              <col className="portfolio-column-daily-result" />
              <col className="portfolio-column-daily-percent" />
              <col className="portfolio-column-actions" />
            </colgroup>
            <thead>
              <tr>
                <th className="portfolio-cell-asset">Aktywo</th>
                <th className="portfolio-cell-kind">Typ</th>
                <th className="portfolio-cell-quantity">Ilość</th>
                <th className="portfolio-cell-average-price">Średni zakup</th>
                <th className="portfolio-cell-unit-price">Kurs jednostkowy</th>
                <th className="portfolio-cell-profit-loss">P/L {baseCurrency}</th>
                <th className="portfolio-cell-profit-percent">Zysk %</th>
                <th className="portfolio-cell-daily-result">Wynik dzienny</th>
                <th className="portfolio-cell-daily-percent">Zmiana dzienna %</th>
                <th className="portfolio-cell-actions" />
              </tr>
            </thead>

            {filteredGroups.length === 0 ? (
              <tbody>
                <tr>
                  <td className="empty-row" colSpan={10}>
                    Brak pozycji. Dodaj pierwsze aktywo formularzem powyżej.
                  </td>
                </tr>
              </tbody>
            ) : (
              <SortableContext
                items={sortableGroupKeys}
                strategy={verticalListSortingStrategy}
              >
                {filteredGroups.map((group) => (
                  <SortableGroupSection
                    key={group.key}
                    group={group}
                    fxRates={fxRates}
                    baseCurrency={baseCurrency}
                    isExpanded={Boolean(expandedGroups[group.key])}
                    isManualSortMode={isManualSortMode}
                    isManualReorderLocked={isManualReorderLocked}
                    onToggleGroup={toggleGroup}
                    onRemove={onRemove}
                    canSetManualPrice={canSetManualPrice}
                    isManualPricePending={isManualPricePending}
                    onOpenManualPrice={(group) => setManualPriceGroupKey(group.key)}
                  />
                ))}
              </SortableContext>
            )}
          </table>

          <DragOverlay>
            {activeGroup ? <GroupDragOverlayCard group={activeGroup} /> : null}
          </DragOverlay>
        </DndContext>
      </div>
      {manualPriceGroup && onUpdateManualPrice && onClearManualPrice ? (
        <ManualAssetPriceDialog
          group={manualPriceGroup}
          pending={isManualPricePending}
          error={manualPriceError}
          onUpdate={onUpdateManualPrice}
          onClear={onClearManualPrice}
          onClose={() => setManualPriceGroupKey(null)}
        />
      ) : null}
    </section>
  );
}
