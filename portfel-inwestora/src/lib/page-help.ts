import type { WorkspaceRouteKey } from "@/lib/workspace-routes";

/**
 * What the "?" next to a page title explains: what the page shows, how its figures are counted
 * and what can be done there. The one-line description of the page is shown above these points.
 */
export const PAGE_HELP: Record<WorkspaceRouteKey, readonly string[]> = {
  dashboard: [
    "Pokazuje wybrany zakres: jeden portfel albo kilka razem. Zakres i walutę wybierasz u góry strony.",
    "„Edytuj pulpit” pozwala dodać, usunąć i przestawić kafelki. Zmiany zostają po „Zapisz pulpit”.",
  ],
  positions: [
    "Lista tego, co masz teraz. Kliknij pozycję, aby zobaczyć wykres z Twoimi zakupami i sprzedażami.",
    "„Dziś” to zmiana od poprzedniego zamknięcia. „Zysk bez dywidend” to wynik kursów i sprzedaży, bez dywidend, odsetek i opłat.",
    "„Dodaj transakcję” zapisuje kupno lub sprzedaż. Mexo nie składa zleceń giełdowych. CFD i krótka sprzedaż mają osobne zakładki.",
    "ETF i ETC dodasz w tym samym rynku. Rodzaj notowanego funduszu zmienisz w jego podglądzie.",
  ],
  operations: [
    "Wszystkie zapisane transakcje i operacje, od najnowszych. Możesz je filtrować i szukać po walorze.",
    "Sprzedaż można cofnąć w widoku jednego portfela, o ile nie opierają się na niej późniejsze transakcje.",
  ],
  dividends: [
    "„Netto” to kwota po podatku, „brutto” przed podatkiem. Wypłaty w walutach pokazujemy też w złotych po kursie z dnia wypłaty, gdy go znamy.",
    "Zakładki: dochód z wykresami, nadchodzące wypłaty, dodawanie dywidendy i historia.",
  ],
  cash: [
    "Salda kont w każdej walucie osobno oraz wpłaty, wypłaty, przelewy i przewalutowania.",
    "Portfel „z gotówką” nie pozwala zejść poniżej zera i proponuje dopisanie brakującej wpłaty. Portfel „bez gotówki” liczy zakupy jak wpłaty, a sprzedaże i dywidendy jak wypłaty. Tryb wybierasz w Portfelach.",
  ],
  recurring: [
    "Tu planujesz powtarzające się wpłaty, wypłaty i opłaty, na przykład comiesięczną wpłatę na IKE.",
    "Nic nie księguje się samo: gdy przyjdzie termin, zapisujesz operację jednym kliknięciem.",
  ],
  cfd: [
    "CFD to kontrakt na różnicę kursu, także na pary walutowe. Do portfela liczy się tylko jego wynik, a nie cała wartość kontraktu.",
    "Parę walutową wybierzesz z listy; kurs i wykres pochodzą wtedy z rynku. Mnożnik innych kontraktów weź ze specyfikacji brokera. Opłat za noc nie naliczamy automatycznie.",
  ],
  shortSelling: [
    "Krótka sprzedaż: sprzedajesz pożyczone walory i później je odkupujesz. Zysk powstaje, gdy kurs spada.",
    "„Sprzedaj krótko” otwiera pozycję, a „Odkup” ją zamyka. Depozytu i kosztu pożyczenia nie liczymy automatycznie.",
  ],
  performance: [
    "XIRR to roczny zwrot uwzględniający daty Twoich wpłat i wypłat. CAGR to średni roczny zwrot niezależny od wpłat; wymaga co najmniej roku historii.",
    "„Okresy” pokazują zwroty w miesiącach i latach. Lata możesz porównać z wybranym benchmarkiem, na przykład z inflacją albo S&P 500.",
    "Gdy w historii brakuje danych, nie pokazujemy procentów, które mogłyby wprowadzić w błąd; strona mówi, czego brakuje.",
  ],
  sources: [
    "Rozkłada wynik na części: zmiany kursów, kursy walut, dywidendy, odsetki, prowizje i podatki.",
    "Dzięki temu widać, czy zarabiasz na kursach, na walucie, czy na wypłatach.",
  ],
  risk: [
    "Max Drawdown to największy spadek od szczytu. Zmienność mówi, jak mocno wahają się dzienne wyniki.",
    "Sharpe i Sortino porównują zwrot z ryzykiem, a Beta i Alpha odnoszą portfel do benchmarku. Potrzebna jest odpowiednio długa, pełna historia.",
  ],
  health: [
    "Sprawdza portfel stałymi regułami: koncentrację, waluty, gotówkę i jakość danych.",
    "To nie jest ocena opłacalności ani rekomendacja inwestycyjna.",
  ],
  charts: [
    "Wartość portfela, wpłacony kapitał i wynik w czasie. Zakres dat wybierasz nad wykresem.",
    "W „Portfel vs benchmark” dodasz własne punkty odniesienia, na przykład indeks albo ETF.",
  ],
  structure: [
    "Pokazuje, z czego składa się portfel: klasy aktywów, rynki i koncentrację.",
    "„W czasie” pokazuje, jak udziały zmieniały się w kolejnych miesiącach.",
  ],
  currencies: [
    "Pokazuje, w jakich walutach naprawdę trzymasz pieniądze. Walutą ETF-a nie musi być waluta jego notowania.",
    "Skład walutowy funduszu możesz podać z jego karty informacyjnej.",
  ],
  periodReturns: [
    "Zyski i straty w kolejnych dniach, tygodniach, miesiącach i latach.",
    "Wpłaty i wypłaty nie są tu liczone jako zysk ani strata.",
  ],
  closed: [
    "Zakończone inwestycje: każda sprzedaż z zakupami, które zamknęła, dopasowanymi od najstarszego (FIFO).",
    "Kalendarz zamknięć pokazuje wynik zrealizowany w poszczególnych dniach.",
  ],
  reports: [
    "Zysk według rodzaju inwestycji i konta oraz lista walorów na każdym koncie.",
  ],
  assetCharts: [
    "Kurs wybranego waloru z Twoimi transakcjami: plus to zakup, minus to sprzedaż. Przerywana linia to średnia cena kupna.",
    "Pod wykresem mogą być dywidendy i komunikaty ESPI; w legendzie można je ukryć.",
  ],
  heatmap: [
    "Każde pole to walor: wielkość pola odpowiada jego wartości, a kolor zmianie kursu.",
    "W „Spółki na mapie” możesz przełączyć na Obserwowane: tam pola są równe, a kolor pokazuje dzisiejszą zmianę. Mapa zawsze otwiera się na portfelu.",
  ],
  assetQuotes: [
    "Zmiany kursów Twoich walorów w różnych okresach, w walucie notowania, bez dywidend.",
    "„Max” liczy od najstarszego dostępnego notowania. Kliknij nazwę, aby otworzyć wykres.",
  ],
  assetCompare: [
    "Wszystkie linie startują od 0%, więc porównujesz zmiany, a nie ceny.",
    "Możesz dodać dowolny walor wyszukiwarką, także taki, którego nie masz. Naraz zmieści się osiem.",
  ],
  watchlist: [
    "Spółki z GPW, które śledzisz bez kupowania. Ich raporty i dywidendy pojawiają się w kalendarzach.",
  ],
  instruments: [
    "Wyszukiwarka instrumentów. Z wyniku przejdziesz do dodania transakcji albo obserwowania spółki.",
  ],
  events: [
    "Terminy raportów okresowych spółek z GPW: Twoich, obserwowanych albo wszystkich.",
    "Spółki czasem zmieniają daty, dlatego ważne terminy sprawdzaj w komunikacie spółki.",
  ],
  dividendCalendar: [
    "Dni dywidendy i wypłaty spółek z GPW. Dzień dywidendy decyduje, kto dostanie wypłatę.",
  ],
  meetings: [
    "Zwyczajne i nadzwyczajne walne zgromadzenia spółek z GPW.",
    "O prawie do udziału decyduje dzień rejestracji, który przypada przed zgromadzeniem.",
  ],
  espi: [
    "Komunikaty, które spółki publikują w oficjalnym systemie ESPI. Przy każdym jest odnośnik do źródła.",
  ],
  calendarFeeds: [
    "Adres kalendarza, który dodasz w Google, Outlooku albo telefonie. Terminy aktualizują się tam same.",
  ],
  import: [
    "Wczytuje historię z pliku brokera. Przed zapisem zobaczysz podgląd tego, co zostanie dodane.",
    "Import nie jest blokowany, gdy brakuje gotówki. Brakujące wpłaty możesz potem uzupełnić w Gotówce.",
  ],
  taxes: [
    "Zestawienie pomocne przy PIT-38: sprzedaże i dywidendy zagraniczne po kursach NBP, koszt według FIFO.",
    "To nie jest porada podatkowa. Na dole strony jest opisane, co zostało policzone, a co pominięte.",
  ],
  oki: [
    "Porównuje dwa podatki od tych samych portfeli rok po roku: podatek Belki na zwykłym koncie i coroczny podatek od wartości aktywów na koncie OKI.",
    "OKI działa od 2027 roku, więc wcześniejsze lata są hipotetyczne. Podatek OKI płaci się od wartości ponad zwolnienie, także gdy rok kończy się stratą.",
    "Zwolnienie mają tylko niektóre aktywa, np. polskie akcje i złoty na koncie, a akcje zagraniczne nie. Na dole strony widać, do której grupy trafił każdy walor.",
    "To symulacja, a nie rozliczenie ani porada podatkowa.",
  ],
  fire: [
    "Pokazuje, jaki kapitał pozwoliłby żyć z oszczędności i za ile lat możesz go mieć.",
    "To symulacja przy założonych przez Ciebie stopach zwrotu i inflacji, a nie prognoza.",
  ],
  compoundInterest: [
    "Pokazuje, jak rosłaby kwota początkowa z miesięcznymi wpłatami przy stałej stopie zwrotu.",
    "To symulacja: prawdziwe zwroty zmieniają się z roku na rok.",
  ],
  portfolios: [
    "Tu dodajesz i usuwasz portfele, wybierasz typ rachunku (zwykły, IKE, IKZE, OKI) i tryb gotówki.",
    "Możesz też pobrać kopię portfela do pliku i przywrócić ją jako nowy portfel.",
  ],
  wealth: [
    "Cały majątek: portfele inwestycyjne oraz lokaty, nieruchomości, ruchomości i kredyty.",
    "„W czasie” pokazuje, jak zmieniał się majątek.",
  ],
  bonds: [
    "Tu kupujesz, sprzedajesz, wykupujesz i zamieniasz polskie obligacje skarbowe EDO, COI i ROS. Obligacje należą do portfela, jak akcje i ETF-y.",
    "Wartość obligacji to cena nominalna z narosłymi odsetkami według oprocentowania serii, przed podatkiem i bez opłaty za wcześniejszy wykup.",
  ],
  deposits: [
    "Wartość lokaty to kapitał plus odsetki narosłe do dziś, po podatku, jeśli go zaznaczysz.",
    "Lokaty liczą się do majątku, ale nie zmieniają gotówki ani wyników portfeli.",
  ],
  loans: [
    "Dla kredytu z harmonogramem saldo i raty liczymy z kwoty, okresu i oprocentowania. Bez harmonogramu wpisujesz saldo sam.",
    "Harmonogram w banku może się różnić, na przykład przy zmiennym oprocentowaniu lub nadpłatach.",
  ],
  realEstate: [
    "Wartość nieruchomości wpisujesz sam. Gdy ją zmienisz, poprzednia zostaje w historii majątku.",
    "„Zmiana roczna” służy tylko do prognozy na rok.",
  ],
  movables: [
    "Samochody, złoto, kolekcje i inne rzeczy. Wartość wpisujesz i zmieniasz sam.",
  ],
  settings: [
    "Ustawienia konta: wygląd, formaty liczb i dat, waluta, bezpieczeństwo i Twoje dane.",
  ],
};
