import type { LegalDocumentVersion } from "@/lib/legal-documents";

/**
 * Regulamin Mexo na czas darmowej bety. Pola "DO UZUPEŁNIENIA" to dane operatora, których nie ma w
 * publicznym repozytorium; do ich wpisania i zatwierdzenia (LEGAL_DOCUMENT_APPROVALS) strona pokazuje
 * dokument jako projekt. Tekst nie jest poradą prawną; przed publikacją warto, żeby przejrzał go prawnik.
 */
export const TERMS_DRAFT: LegalDocumentVersion = {
  kind: "terms",
  version: "1.0.0-projekt",
  title: "Regulamin serwisu Mexo",
  status: "draft",
  sections: [
    { heading: "§ 1. Postanowienia ogólne", paragraphs: [
      "1. Regulamin określa zasady korzystania z serwisu Mexo dostępnego pod adresem mexo.com.pl, w tym rodzaje i zakres usług świadczonych drogą elektroniczną, warunki zawierania i rozwiązywania umów oraz tryb reklamacji. Jest regulaminem w rozumieniu art. 8 ustawy z dnia 18 lipca 2002 r. o świadczeniu usług drogą elektroniczną.",
      "2. Operatorem serwisu i usługodawcą jest: [DO UZUPEŁNIENIA: imię i nazwisko albo nazwa firmy, adres, NIP i REGON, jeśli są], zwany dalej „Operatorem”. Kontakt z Operatorem: [DO UZUPEŁNIENIA: adres e-mail].",
      "3. Regulamin jest udostępniony bezpłatnie na stronie mexo.com.pl/terms w sposób, który pozwala go pobrać, zapisać i wydrukować.",
    ] },
    { heading: "§ 2. Definicje", paragraphs: [
      "Mexo, Serwis – aplikacja internetowa do zapisywania i analizowania własnych inwestycji i majątku, prowadzona przez Operatora.",
      "Użytkownik – pełnoletnia osoba fizyczna, która założyła Konto. Konsument – Użytkownik będący konsumentem w rozumieniu art. 22¹ Kodeksu cywilnego. Przedsiębiorca na prawach konsumenta – osoba fizyczna zawierająca umowę bezpośrednio związaną z jej działalnością gospodarczą, gdy umowa nie ma dla niej charakteru zawodowego; przysługują jej prawa konsumenta wskazane w ustawie o prawach konsumenta.",
      "Konto – indywidualne konto Użytkownika w Serwisie, chronione hasłem lub logowaniem przez Google.",
      "Beta – obecny, testowy etap rozwoju Serwisu, w którym Serwis jest bezpłatny, a jego funkcje mogą się zmieniać.",
      "Dane Użytkownika – informacje wprowadzone lub zaimportowane przez Użytkownika, w szczególności portfele, rachunki, transakcje, operacje gotówkowe, dywidendy, lokaty, kredyty, nieruchomości, ruchomości i notatki.",
      "Dane rynkowe – notowania, kursy walut, wartości indeksów, informacje o spółkach i wydarzeniach korporacyjnych oraz inne dane pobierane przez Serwis od zewnętrznych dostawców.",
    ] },
    { heading: "§ 3. Rodzaj i zakres usług", paragraphs: [
      "1. W ramach Konta Operator świadczy usługę prowadzenia Konta, która pozwala w szczególności: zapisywać portfele, transakcje i operacje gotówkowe; importować historię z plików biur maklerskich; oglądać wycenę portfeli, wyniki, stopy zwrotu, strukturę, ryzyko, dywidendy i zestawienia pomocnicze do rozliczenia podatku; zapisywać lokaty, kredyty, nieruchomości, ruchomości i obligacje skarbowe; korzystać z kalendarzy i list obserwowanych spółek.",
      "2. Bez zakładania Konta można korzystać z publicznych narzędzi Serwisu, takich jak kalendarz raportów spółek, kalkulator FIRE i kalkulator procentu składanego.",
      "3. Mexo nie jest firmą inwestycyjną ani biurem maklerskim. Nie składa zleceń, nie przechowuje pieniędzy ani instrumentów finansowych, nie ma dostępu do rachunków Użytkownika w bankach i biurach maklerskich i nie łączy się z nimi. Transakcje w Serwisie są wyłącznie zapisem prowadzonym przez Użytkownika.",
    ] },
    { heading: "§ 4. Darmowa beta", paragraphs: [
      "1. W okresie Bety korzystanie z Serwisu jest bezpłatne. Operator nie pobiera opłat i nie prosi o dane karty płatniczej.",
      "2. Beta jest wersją testową: funkcje mogą być dodawane, zmieniane lub wycofywane, mogą występować błędy i przerwy w działaniu. Operator może wprowadzać limity, na przykład liczby portfeli lub walorów, z zachowaniem dostępu Użytkownika do już zapisanych danych.",
      "3. Jeżeli Operator zdecyduje o wprowadzeniu płatnych planów, poinformuje Użytkowników co najmniej 30 dni wcześniej, na adres e-mail przypisany do Konta i w Serwisie. Płatny plan będzie wymagał odrębnego, świadomego zamówienia; samo dalsze korzystanie z Serwisu nie spowoduje żadnej opłaty. Użytkownik, który nie wybierze płatnego planu, zachowa możliwość pobrania swoich danych.",
    ] },
    { heading: "§ 5. Wymagania techniczne i zagrożenia", paragraphs: [
      "1. Do korzystania z Serwisu potrzebne są: urządzenie z dostępem do internetu, aktualna przeglądarka internetowa z włączoną obsługą JavaScript i plików cookies oraz aktywny adres e-mail.",
      "2. Korzystanie z usług elektronicznych wiąże się z typowymi zagrożeniami, takimi jak wyłudzanie danych logowania (phishing), złośliwe oprogramowanie czy przejęcie konta poczty. Operator zaleca używanie silnego, niepowtarzalnego hasła, aktualnego oprogramowania i sprawdzanie, czy strona logowania ma adres mexo.com.pl. Operator nigdy nie prosi o podanie hasła w wiadomości e-mail.",
    ] },
    { heading: "§ 6. Zawarcie umowy i Konto", paragraphs: [
      "1. Umowa o prowadzenie Konta zostaje zawarta na czas nieokreślony z chwilą założenia Konta, po zaakceptowaniu Regulaminu. Rejestracja wymaga podania adresu e-mail i hasła albo, jeśli Serwis to umożliwia, zalogowania przez konto Google. Operator może poprosić o potwierdzenie adresu e-mail linkiem wysłanym na ten adres.",
      "2. Konto może założyć wyłącznie osoba pełnoletnia, posiadająca pełną zdolność do czynności prawnych. Konto jest osobiste: Użytkownik nie udostępnia go innym osobom i dba o poufność hasła.",
      "3. Użytkownik podaje prawdziwy adres e-mail, który należy do niego, i aktualizuje go w razie zmiany.",
    ] },
    { heading: "§ 7. Zasady korzystania z Serwisu", paragraphs: [
      "1. Użytkownik korzysta z Serwisu zgodnie z prawem, Regulaminem i dobrymi obyczajami. Zakazane jest dostarczanie treści o charakterze bezprawnym.",
      "2. Zakazane jest w szczególności: zakłócanie działania Serwisu lub próby uzyskania dostępu do cudzych kont i danych; automatyczne pobieranie danych z Serwisu (np. skryptami, robotami) poza funkcjami, które Serwis do tego udostępnia; obchodzenie limitów i zabezpieczeń; korzystanie z Serwisu w celu świadczenia usług innym osobom.",
      "3. Dane rynkowe udostępniane w Serwisie służą wyłącznie do osobistego, niekomercyjnego użytku Użytkownika. Nie wolno ich dalej rozpowszechniać, sprzedawać ani publikować. Takie ograniczenia wynikają z umów i zasad dostawców danych, w tym giełd.",
    ] },
    { heading: "§ 8. Dane Użytkownika", paragraphs: [
      "1. Użytkownik odpowiada za poprawność i kompletność Danych Użytkownika, w tym danych zaimportowanych z plików. Przed zapisem importu Serwis pokazuje podgląd operacji.",
      "2. Dane Użytkownika należą do Użytkownika. Operator przetwarza je wyłącznie w zakresie potrzebnym do świadczenia usług: przechowuje je, wykonuje na nich obliczenia i tworzy kopie zapasowe. Operator nie sprzedaje Danych Użytkownika, nie udostępnia ich innym Użytkownikom i nie wykorzystuje ich do reklam.",
      "3. W każdej chwili Użytkownik może pobrać kopię swoich danych w ustawieniach Konta (Prywatność i dane).",
    ] },
    { heading: "§ 9. Dane rynkowe i obliczenia", paragraphs: [
      "1. Dane rynkowe pochodzą od zewnętrznych dostawców, a kursy walut także z tabel Narodowego Banku Polskiego. Mogą być opóźnione, niekompletne lub zawierać błędy; notowania nie są danymi czasu rzeczywistego. Dla instrumentów bez notowań Użytkownik może wpisać cenę ręcznie.",
      "2. Wyniki, stopy zwrotu, wyceny obligacji, lokat i kredytów oraz zestawienia podatkowe są obliczane automatycznie, według metod opisanych w Serwisie, i mogą upraszczać rzeczywistość. Zestawienie pomocne przy PIT-38 nie zastępuje zeznania podatkowego, dokumentów od biura maklerskiego ani porady doradcy podatkowego.",
      "3. Operator dokłada starań, aby dane i obliczenia były poprawne, i poprawia zgłoszone błędy bez zbędnej zwłoki, ale nie gwarantuje ich bezbłędności.",
    ] },
    { heading: "§ 10. Charakter informacyjny", paragraphs: [
      "1. Treści w Serwisie mają charakter wyłącznie informacyjny i edukacyjny. Nie są rekomendacją inwestycyjną w rozumieniu rozporządzenia Parlamentu Europejskiego i Rady (UE) nr 596/2014 w sprawie nadużyć na rynku, nie są doradztwem inwestycyjnym, podatkowym ani prawnym i nie stanowią oferty w rozumieniu Kodeksu cywilnego.",
      "2. Decyzje inwestycyjne Użytkownik podejmuje samodzielnie i na własne ryzyko. Inwestowanie wiąże się z ryzykiem utraty części lub całości kapitału, a wyniki z przeszłości nie gwarantują przyszłych.",
    ] },
    { heading: "§ 11. Odpowiedzialność", paragraphs: [
      "1. Operator nie odpowiada za decyzje inwestycyjne i ich skutki, za błędy w Danych Użytkownika ani za treść i dostępność Danych rynkowych dostarczanych przez podmioty trzecie.",
      "2. Operator może czasowo ograniczyć dostęp do Serwisu z powodu prac technicznych, aktualizacji lub awarii, starając się, by przerwy były jak najkrótsze.",
      "3. Postanowienia tego paragrafu nie wyłączają ani nie ograniczają odpowiedzialności Operatora wobec Konsumentów i Przedsiębiorców na prawach konsumenta w zakresie, w jakim przepisy bezwzględnie obowiązujące na to nie pozwalają, w szczególności za brak zgodności usługi cyfrowej z umową, ani odpowiedzialności za szkodę wyrządzoną umyślnie.",
    ] },
    { heading: "§ 12. Reklamacje", paragraphs: [
      "1. Reklamacje dotyczące działania Serwisu, w tym braku zgodności usługi cyfrowej z umową, można składać na adres e-mail Operatora wskazany w § 1. Reklamacja powinna zawierać adres e-mail Konta, opis problemu i, jeśli to możliwe, datę jego wystąpienia oraz zrzut ekranu.",
      "2. Operator odpowiada na reklamację w terminie 14 dni od jej otrzymania, na adres e-mail, z którego ją wysłano.",
      "3. Usługa jest bezpłatna, więc w razie braku zgodności z umową Użytkownikowi przysługuje przede wszystkim prawo żądania doprowadzenia usługi do zgodności z umową, a także prawo odstąpienia od umowy na zasadach ustawy o prawach konsumenta.",
    ] },
    { heading: "§ 13. Odstąpienie od umowy, usunięcie Konta i rozwiązanie umowy", paragraphs: [
      "1. Konsument i Przedsiębiorca na prawach konsumenta może odstąpić od umowy w terminie 14 dni od jej zawarcia bez podawania przyczyny, wysyłając oświadczenie na adres e-mail Operatora albo usuwając Konto. Odstąpienie nie wiąże się z żadnymi kosztami.",
      "2. Niezależnie od tego Użytkownik może w każdej chwili, bez kosztów, rozwiązać umowę, usuwając Konto w ustawieniach (Prywatność i dane). Przed usunięciem może pobrać kopię swoich danych. Dane są usuwane z bazy Serwisu niezwłocznie; z kopii zapasowych znikają w terminie wskazanym w polityce prywatności.",
      "3. Operator może rozwiązać umowę z zachowaniem 30-dniowego okresu wypowiedzenia z ważnych przyczyn, takich jak zakończenie działania Serwisu lub zmiana przepisów uniemożliwiająca świadczenie usługi, informując o tym Użytkownika e-mailem.",
      "4. Operator może rozwiązać umowę ze skutkiem natychmiastowym, gdy Użytkownik rażąco narusza Regulamin, w szczególności § 7, a jeżeli naruszenie da się usunąć – gdy nie zaprzestał go mimo wezwania.",
      "5. Konto, w którym przez 30 dni od rejestracji nie potwierdzono adresu e-mail, oraz Konto nieużywane przez 24 miesiące mogą zostać usunięte. O planowanym usunięciu nieużywanego Konta Operator uprzedzi Użytkownika e-mailem co najmniej 30 dni wcześniej.",
    ] },
    { heading: "§ 14. Dane osobowe", paragraphs: [
      "Administratorem danych osobowych Użytkowników jest Operator. Zasady przetwarzania danych osobowych, prawa Użytkowników i informacje o plikach cookies opisuje polityka prywatności dostępna na stronie mexo.com.pl/privacy.",
    ] },
    { heading: "§ 15. Własność intelektualna", paragraphs: [
      "Serwis, w tym jego kod, wygląd, nazwa i treści przygotowane przez Operatora, jest chroniony prawem. Operator udziela Użytkownikowi niewyłącznej, nieprzenoszalnej licencji na korzystanie z Serwisu w zakresie potrzebnym do korzystania z jego funkcji na własne potrzeby, na czas trwania umowy.",
    ] },
    { heading: "§ 16. Zmiany Regulaminu", paragraphs: [
      "1. Operator może zmienić Regulamin z ważnych przyczyn: zmiany przepisów, zmiany zakresu lub sposobu świadczenia usług (w tym zakończenia Bety), zmiany dostawców danych lub potrzeby zapewnienia bezpieczeństwa.",
      "2. O zmianie Operator informuje co najmniej 14 dni przed jej wejściem w życie, e-mailem i w Serwisie. Użytkownik, który nie akceptuje zmian, może przed tym dniem rozwiązać umowę, usuwając Konto, bez żadnych kosztów.",
    ] },
    { heading: "§ 17. Postanowienia końcowe", paragraphs: [
      "1. Do umowy stosuje się prawo polskie. Wybór prawa nie pozbawia Konsumenta ochrony, jaką zapewniają mu bezwzględnie obowiązujące przepisy państwa jego zwykłego pobytu.",
      "2. Konsument może skorzystać z pozasądowych sposobów rozpatrywania reklamacji i dochodzenia roszczeń, w szczególności z pomocy miejskiego lub powiatowego rzecznika konsumentów, organizacji konsumenckich oraz stałych polubownych sądów konsumenckich przy wojewódzkich inspektorach Inspekcji Handlowej. Informacje o nich są dostępne na stronie Urzędu Ochrony Konkurencji i Konsumentów (uokik.gov.pl).",
      "3. Spory z Użytkownikami niebędącymi konsumentami rozstrzyga sąd właściwy dla siedziby Operatora; spory z Konsumentami – sąd właściwy według przepisów ogólnych.",
      "4. Regulamin obowiązuje od dnia [DO UZUPEŁNIENIA: data wejścia w życie].",
    ] },
  ],
};
