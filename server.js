// ... existing code ...
        "SEVGİ", "SEVİM", "SEYİR", "SEZGİ", "SEZON", "SICAK", "SIÇAN", "SIFAT", "SIFIR",
        "SIĞIR", "SIKMA", "SINAV", "SINIF", "SINIR", "SIRÇA", "SIRIK", "SIRLI", "SIRMA",
// ... existing code ...
        "SUSAM", "SUSUZ", "SÜLÜK", "SÜMÜK", "SÜNGÜ", "SÜPER", "SÜRAT", "SÜREÇ", "SÜRGÜ",
        "SÜRME", "SÜRÜM", "SÜSLÜ", "SÜTÇÜ", "SÜTLÜ", "SÜTUN", "SÜZME", "ŞAFAK", "ŞAHIS",
// ... existing code ...
        "RESMİ", "REYON", "REZİL", "RİMEL", "RİTİM", "ROBOT", "ROKET", "ROMAN", "ROSTO",
        "ROZET", "RÖGAR", "RUBLE", "RUGAN", "RUHLU", "RULET", "RUMUZ", "RUTİN", "RÜTBE",
// ... existing code ...
        "TİPİK", "TİTAN", "TİTİZ", "TOHUM", "TOKAT", "TOLGA", "TONİK", "TOPAÇ", "TOPAL",
// ... existing code ...
async function loadExtendedDictionary() {
    // 30.000+ kelimelik geniş doğrulama havuzu için tüm TDK sözlük kaynaklarını geri yüklüyoruz
    // NOT: Bu kelimeler SADECE tahmin doğrulamaya (VALID_DICTIONARY) eklenir, soru havuzuna (TARGET_POOLS) karışmaz.
    const urls = [
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/ortak_kelimeler.txt',
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/kelimeler.txt',
        'https://raw.githubusercontent.com/mertemin/turkish-word-list/master/words.txt'
    ];

    let loadedSources = 0;
    for (const url of urls) {
        try {
            const res = await fetch(url);
            if (res.ok) {
                const text = await res.text();
                const lines = text.split(/\r?\n/);
                for (let i = 0; i < lines.length; i++) {
                    const clean = lines[i].split(/[\/\s\t,;]/)[0].trim();
                    if (clean.length >= 4 && clean.length <= 7) {
                        const w = toTurkishUpper(clean);
                        if (TR_REGEX.test(w)) {
                            VALID_DICTIONARY[w.length].add(w);
                        }
                    }
                }
                loadedSources++;
            }
        } catch (e) {}
    }

    const totalWords =
        VALID_DICTIONARY[4].size +
        VALID_DICTIONARY[5].size +
        VALID_DICTIONARY[6].size +
        VALID_DICTIONARY[7].size;
    console.log(`📚 ${loadedSources} Türkçe sözlük kaynağı yüklendi. Toplam doğrulama kelimesi: ${totalWords}`);
}

const STEP_PRIZES = { 4: 1000, 5: 2000, 6: 3500, 7: 5000 };
// ... existing code ...