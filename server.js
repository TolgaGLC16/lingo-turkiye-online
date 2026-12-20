const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const mongoose = require('mongoose');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(path.join(__dirname)));

app.get('/', (req, res) => {
    const publicIndex = path.join(__dirname, 'public', 'index.html');
    const rootIndex = path.join(__dirname, 'index.html');
    if (fs.existsSync(publicIndex)) {
        return res.sendFile(publicIndex);
    }
    if (fs.existsSync(rootIndex)) {
        return res.sendFile(rootIndex);
    }
    return res.status(404).send('index.html bulunamadı.');
});

app.use(express.json());
app.use(express.static(path.join(__dirname)));

const PORT = process.env.PORT || 10000;
const MONGO_URI = process.env.MONGO_URI || '';
const JWT_SECRET = process.env.JWT_SECRET || 'kelime-kapismasi-gizli-anahtar-2026';

// ============================================================================
// TÜRKÇE KARAKTER VE SÖZLÜK YARDIMCILARI
// ============================================================================
const TR_REGEX = /^[ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ]+$/;

function toTurkishUpper(str) {
    if (!str) return '';
    return String(str)
        .replace(/i/g, 'İ')
        .replace(/ı/g, 'I')
        .toLocaleUpperCase('tr-TR')
        .trim();
}

const VALID_DICTIONARY = {
    4: new Set(),
    5: new Set(),
    6: new Set(),
    7: new Set()
};

const TARGET_POOLS = {
    4: [],
    5: [],
    6: [],
    7: []
};

// Günlük ve anlaşılır kelimelerden oluşan soru havuzu
const CURATED_WORDS = {
    4: [
        "AÇIK", "ADIM", "AĞAÇ", "AİLE", "AKIL", "ALEV", "ALTI", "ANNE", "ARKA", "ATEŞ",
        "AYAK", "AYNA", "BABA", "BALO", "BATI", "BİNA", "BOYA", "CAMİ", "CEZA", "ÇATI",
        "ÇİLE", "DANS", "DEDE", "DERE", "DERS", "DOĞA", "DOST", "DÖRT", "ELMA", "EMEK",
        "ESKİ", "EVET", "FARE", "FİLM", "FUAR", "GECE", "GEMİ", "GENÇ", "HALI", "HAVA",
        "IŞIK", "İLAÇ", "İMZA", "İNCE", "İPEK", "KALE", "KALP", "KAPI", "KARA", "KART",
        "KASA", "KEDİ", "KENT", "KİRA", "KOKU", "KOVA", "KRAL", "KULE", "KUTU", "KUZU",
        "LALE", "LİRA", "MASA", "MAVİ", "MİDE", "MODA", "MÜZE", "NANE", "NOTA", "OCAK",
        "ODUN", "OKUL", "OLAY", "ONUR", "ORDU", "OTEL", "OYUN", "ÖDEV", "ÖDÜL", "ÖMÜR",
        "ÖYKÜ", "PARA", "PARK", "PERİ", "PİDE", "PLAN", "PUAN", "RENK", "RÜYA", "SAAT",
        "SARI", "SAYI", "SIRA", "SOBA", "SORU", "SPOR", "ŞAKA", "ŞANS", "ŞİİR", "TAZE",
        "TREN", "TÜRK", "UÇAK", "UMUT", "UZAY", "ÜLKE", "ÜZÜM", "VADİ", "VAZO", "YAPI",
        "YAZI", "YENİ", "YUVA", "ZEKA", "ACIL", "AĞIZ", "AKAR", "AKŞAM", "ALAN", "ALIM",
        "ALIN", "AMAÇ", "ANIT", "ARAZ", "ARPA", "ASIR", "AŞK", "ATIK", "ATOL", "AYAR",
        "AYIP", "AYNI", "AZİM", "BAĞA", "BAKI", "BALA", "BANA", "BANT", "BARI", "BASİ",
        "BAŞA", "BAYA", "BEZİ", "BİLE", "BİNE", "BİRİ", "BOĞA", "BOLU", "BORÇ", "BOŞA",
        "BOYU", "BUĞU", "BULA", "BURÇ", "BUZLU", "CANI", "CİLT", "CİNS", "CİVA", "CUMA",
        "ÇABA", "ÇAĞA", "ÇAKI", "ÇALI", "ÇAPA", "ÇARE", "ÇAYI", "ÇEKİ", "ÇENE", "ÇERİ",
        "ÇIĞA", "ÇIKI", "ÇİNİ", "ÇİVİ", "ÇİZİ", "ÇÖRE", "ÇUVAL", "DAHA", "DAİM", "DAKİ",
        "DALI", "DAMA", "DANA", "DARA", "DARI", "DATA", "DAVA", "DAYI", "DEFA", "DELİ",
        "DEPO", "DERİ", "DEVİ", "DİLİ", "DİNİ", "DİRİ", "DİZİ", "DOĞU", "DOKU", "DOLU",
        "DÖŞE", "DUDA", "DURU", "DUYU", "DÜŞÜ", "EBAT", "ECEL", "EDAT", "EĞİM", "EĞRİ",
        "EKİM", "EKİN", "EKİP", "EKLİ", "ELÇİ", "ELEK", "ELİT", "EMİN", "EMİR", "ENİK",
        "ERİK", "ERİM", "ESER", "ESİN", "ESİR", "EŞİK", "EŞİT", "EŞYA", "ETAP", "ETEK",
        "ETİK", "ETKİ", "EVİN", "EVLİ", "EYLÜ", "EZGİ", "EZİK", "FAİZ", "FARK", "FARS",
        "FİDE", "FİLE", "FİLO", "FİRE", "FOÇA", "FOTO", "FÜZE", "GAGA", "GARA", "GAZA",
        "GEBE", "GEÇE", "GERİ", "GEZİ", "GIDA", "GİBİ", "GİSE", "GOLF", "GÖLÜ", "GÖRE",
        "GÖZE", "GÜCÜ", "GÜLÜ", "GÜNÜ", "GÜRE", "GÜZÜ", "HACI", "HADİ", "HAİN", "HAKA",
        "HALA", "HALK", "HAMİ", "HANE", "HANİ", "HARF", "HAST", "HATA", "HAYA", "HECE",
        "HEMEN", "HEPS", "HİLE", "HİND", "HİSİ", "HOCA", "HURİ", "ILIK", "IRAK", "ISIL",
        "ISKA", "İADE", "İBRE", "İCAT", "İÇİN", "İÇKİ", "İDAM", "İDEA", "İFŞA", "İĞNE",
        "İHALE", "İKİZ", "İKNA", "İLAN", "İLÇE", "İLGİ", "İLİK", "İLİM", "İLKE", "İMAJ",
        "İMAL", "İMAN", "İMAR", "İMHA", "İMKAN", "İNAÇ", "İNAT", "İNEK", "İNİŞ", "İPİN",
        "İPUC", "İRADE", "İRİS", "İSİM", "İSLİ", "İSTE", "İŞAR", "İŞÇİ", "İŞİT", "İŞTE",
        "İTAAT", "İTFA", "İTME", "İZAH", "İZİN", "JANT", "JÖLE", "JUDO", "KAÇA", "KAFA",
        "KAFE", "KALA", "KAMA", "KAMU", "KANA", "KANİ", "KARE", "KARI", "KARS", "KATI",
        "KAYA", "KAYI", "KAZA", "KEÇE", "KEÇİ", "KEFE", "KEKİK", "KEME", "KERE", "KESE",
        "KESİ", "KISA", "KIŞA", "KIYI", "KİLO", "KİLİ", "KİMİ", "KİŞİ", "KOCA", "KOÇU",
        "KOLA", "KOLİ", "KOLU", "KOMA", "KONİ", "KONU", "KORO", "KORU", "KOŞA", "KOŞU",
        "KOTA", "KOYU", "KOZA", "KÖLE", "KÖŞE", "KÖYÜ", "KREM", "KREŞ", "KRİZ", "KROM",
        "KUĞU", "KULA", "KULU", "KUMA", "KUPA", "KURA", "KURT", "KURU", "KUŞU", "KÜFE",
        "KÜME", "KÜPE", "KÜRE", "KÜRK", "KÜSÜ", "LAKA", "LAMA", "LAPA", "LEKE", "LİFT",
        "LİGE", "LİNK", "LİSE", "LİVA", "LOBA", "LODA", "LOGO", "LÜKS", "MAAŞ", "MAÇA",
        "MALA", "MALİ", "MAMA", "MANA", "MARŞ", "MART", "MAŞA", "MATA", "MAYA", "MAYO",
        "MAZI", "MENÜ", "MERA", "MERT", "MEŞE", "META", "MEZE", "MİNE", "MİNİ", "MİRA",
        "MİSA", "MİSK", "MİTİ", "MOLA", "MUMA", "MUTA", "NAİL", "NAZİ", "NEDE", "NEŞE",
        "NİCE", "NİDA", "NİNE", "NİYET", "NOEL", "NORM", "NÜKS", "OBEZ", "OBJE", "OBUR",
        "ODAK", "OĞUL", "OKEY", "OKUR", "OLGU", "OLUK", "OLUR", "OMUZ", "ONAY", "ONCA",
        "ONLU", "OPUS", "ORAN", "ORKA", "ORMAN", "ORTA", "ORUÇ", "OTUZ", "OVAL", "OYMA",
        "OYSA", "ÖBEK", "ÖBÜR", "ÖCÜN", "ÖDÜN", "ÖĞLE", "ÖĞÜN", "ÖĞÜT", "ÖKÜZ", "ÖLÇÜ",
        "ÖLÜM", "ÖNCE", "ÖNÜM", "ÖPÜŞ", "ÖRGÜ", "ÖRTÜ", "ÖRÜK", "ÖTME", "ÖVGÜ", "ÖZET",
        "ÖZGÜ", "ÖZÜR", "PAÇA", "PALA", "PANO", "PAPA", "PAŞA", "PATA", "PAYI", "PEÇE",
        "PEKİ", "PENS", "PEST", "PİKE", "PİLİ", "PİPO", "PİRE", "PİST", "PLAK", "POLO",
        "POMP", "POSA", "POST", "POZU", "PÖÇÜ", "PRES", "PRİM", "PRİZ", "PUFİ", "PUSU",
        "RACA", "RAFA", "RAKI", "RAMP", "RAST", "REİS", "REJİ", "RESM", "RİCA", "RİSK",
        "RİTM", "ROBA", "ROKA", "ROLÜ", "RÖLE", "RUHU", "RULO", "RUŞE", "RÜCU", "SAHA",
        "SAHİ", "SAİT", "SAKA", "SALA", "SALI", "SALT", "SANA", "SANİ", "SAPA", "SAPI",
        "SARA", "SARF", "SARP", "SATI", "SAYA", "SAYE", "SEÇİ", "SEDA", "SEFA", "SEKA",
        "SELE", "SEMA", "SEMT", "SENA", "SENE", "SERA", "SERİ", "SERT", "SEVG", "SEVK",
        "SEZİ", "SIKI", "SILA", "SİLO", "SİMA", "SİNE", "SİTE", "SKOR", "SLOG", "SMAK",
        "SOFA", "SOFU", "SOKU", "SOLA", "SOLO", "SOLU", "SOMA", "SONA", "SONU", "SOPA",
        "SOYA", "SOYU", "SÖKE", "SÖZC", "SÖZÜ", "STİL", "STOK", "STOR", "SUAL", "SULH",
        "SULU", "SUMA", "SUNA", "SUNİ", "SUNU", "SURA", "SURE", "SÜRE", "SÜRÜ", "SÜSÜ",
        "SÜTÜ", "ŞAİR", "ŞAKE", "ŞAKİ", "ŞALE", "ŞALI", "ŞANI", "ŞART", "ŞAŞI", "ŞATO",
        "ŞEFİ", "ŞEHR", "ŞEMA", "ŞERİ", "ŞEYİ", "ŞIFA", "ŞİFA", "ŞİLE", "ŞİMD", "ŞİVE",
        "ŞÖLE", "ŞUBE", "ŞUUR", "TABA", "TABİ", "TABU", "TAHT", "TAKA", "TAKI", "TALA",
        "TANE", "TANI", "TANK", "TAPA", "TAPI", "TARZ", "TASA", "TAŞA", "TAŞI", "TATA",
        "TAVA", "TAVİ", "TAVU", "TAYA", "TAYF", "TAYT", "TEFE", "TEKE", "TEKİ", "TELA",
        "TELİ", "TEMA", "TEPE", "TERE", "TERİ", "TERK", "TERS", "TEST", "TEZİ", "TIPA",
        "TİFO", "TİPİ", "TİRE", "TOKA", "TOPU", "TÖRE", "TUBE", "TUFİ", "TULU", "TUMA",
        "TUNA", "TURİ", "TURP", "TUTA", "TUTU", "TÜRÜ", "TÜYÜ", "UCUZ", "UÇAR", "UÇUK",
        "UÇUŞ", "UFAK", "UFUK", "UĞRA", "UĞUR", "ULAK", "ULUS", "ULVİ", "UMRE", "UNCU",
        "URFA", "USLU", "USUL", "UŞAK", "UTAN", "UYAN", "UYAR", "UYDU", "UYKU", "UYUM",
        "UYUZ", "UZAK", "UZAM", "UZUN", "ÜÇER", "ÜÇLÜ", "ÜCRA", "ÜFÜR", "ÜLKÜ", "ÜLSE",
        "ÜMİT", "ÜNLÜ", "ÜNİK", "ÜREM", "ÜRKÜ", "ÜSDE", "ÜSLU", "ÜSTE", "ÜSTÜ", "ÜŞÜT",
        "ÜVEY", "VAAT", "VAKA", "VAKİ", "VALE", "VALİ", "VAMP", "VANA", "VASF", "VEBA",
        "VEDA", "VEFA", "VELİ", "VERİ", "VETO", "VEYA", "VİDA", "VİRA", "VİZE", "VURGU",
        "YABA", "YADA", "YAĞA", "YAKA", "YAKI", "YALI", "YAMA", "YANA", "YANI", "YARA",
        "YARI", "YASA", "YASI", "YAŞA", "YATA", "YAYA", "YAZI", "YEDİ", "YEİS", "YEKE",
        "YELE", "YEME", "YERE", "YERİ", "YETİ", "YIKI", "YILI", "YİNE", "YOGİ", "YOĞA",
        "YOKA", "YOLA", "YOLU", "YOMA", "YÖRE", "YURT", "YÜCE", "YÜKL", "YÜKÜ", "YÜNÜ",
        "YÜRÜ", "YÜZÜ", "ZAİR", "ZAMK", "ZANA", "ZARF", "ZATI", "ZEKİ", "ZEVK", "ZEYT",
        "ZING", "ZİRA", "ZİYİ", "ZONA", "ZORU", "ZÜLÜ"
    ],
    5: [
        "ABONE", "ADRES", "AKŞAM", "ALTIN", "ARABA", "ARMUT", "ASKER", "ASLAN", "AYRAN", "BADEM",
        "BAHAR", "BAHÇE", "BALIK", "BALON", "BANKA", "BANYO", "BARIŞ", "BEBEK", "BEYAZ", "BEYİN",
        "BİBER", "BİLET", "BİLGİ", "BİTKİ", "BOMBA", "BÖCEK", "BÖREK", "BULUT", "CADDE", "CESUR",
        "CEVAP", "CEVİZ", "ÇANTA", "ÇARŞI", "ÇAYIR", "ÇELİK", "ÇEŞME", "ÇİÇEK", "ÇİLEK", "ÇİMEN",
        "ÇİZME", "ÇOBAN", "ÇOCUK", "ÇORAP", "ÇORBA", "DALGA", "DAMLA", "DAVET", "DEMİR", "DENİZ",
        "DERGİ", "DİLEK", "DOĞRU", "DOKUZ", "DOLAP", "DÖNER", "DUMAN", "DUVAR", "DUYGU", "DÜĞÜN",
        "DÜNYA", "EKMEK", "EKRAN", "ELMAS", "ERKEK", "EYLÜL", "FENER", "FIRIN", "FİDAN", "FİKİR",
        "FİNAL", "FİYAT", "FORMA", "GEYİK", "GİTAR", "GÖLGE", "GÖNÜL", "GÜNEŞ", "GÜVEN", "GÜZEL",
        "HABER", "HAFTA", "HAMUR", "HASTA", "HAVUÇ", "HAVUZ", "HAYAL", "HAYAT", "HEDEF", "HELVA",
        "HOROZ", "HUKUK", "IRMAK", "İNSAN", "İZMİR", "KABAK", "KADIN", "KAĞIT", "KAHVE", "KALEM",
        "KANAT", "KARAR", "KARGA", "KAŞIK", "KAVUN", "KAYIK", "KEBAP", "KEMAN", "KEMER", "KİRAZ",
        "KİTAP", "KOMBİ", "KOMŞU", "KORKU", "KOYUN", "KÖFTE", "KÖPEK", "KÖPRÜ", "KULAK", "KUMAŞ",
        "KURAL", "KUZEY", "KÜÇÜK", "LAMBA", "LİMAN", "LİMON", "LOKUM", "MAKAS", "MANTI", "MARTI",
        "MASAL", "MASKE", "MELEK", "MERAK", "METRO", "MEYVE", "MISIR", "MİDYE", "MORAL", "MOTOR",
        "MUTLU", "MÜZİK", "NEFES", "NEHİR", "NİSAN", "NOHUT", "NOKTA", "ORMAN", "ÖĞLEN", "ÖRDEK",
        "ÖRNEK", "PAKET", "PAMUK", "PASTA", "PAZAR", "PEMBE", "PERDE", "PİLAV", "PİLOT", "PİZZA",
        "POLİS", "RADYO", "RESİM", "ROBOT", "ROMAN", "SABAH", "SABUN", "SAHİL", "SAKIZ", "SALON",
        "SANAT", "SARAY", "SAVAŞ", "SEBZE", "SEVGİ", "SEVİM", "SEYİR", "SEZGİ", "SEZON", "SICAK",
        "SIÇAN", "SIFAT", "SIFIR", "SIĞIR", "SIKMA", "SINAV", "SINIF", "SINIR", "SIRÇA", "SIRIK",
        "SIRLI", "SIRMA", "SİMİT", "SİNEK", "SİYAH", "SOFRA", "SOĞUK", "SOKAK", "SONUÇ", "SUCUK",
        "SUSAM", "SUSUZ", "SÜLÜK", "SÜMÜK", "SÜNGÜ", "SÜPER", "SÜRAT", "SÜREÇ", "SÜRGÜ", "SÜRME",
        "SÜRÜM", "SÜSLÜ", "SÜTÇÜ", "SÜTLÜ", "SÜTUN", "SÜZME", "ŞAFAK", "ŞAHIS", "ŞAHİN", "ŞAPKA",
        "ŞARKI", "ŞEHİR", "ŞEKER", "ŞİFRE", "TABAK", "TABLO", "TAHTA", "TAKIM", "TARİH", "TATİL",
        "TATLI", "TAVUK", "TEKNE", "TEMİZ", "TERZİ", "TİLKİ", "TİPİK", "TİTAN", "TİTİZ", "TOHUM",
        "TOKAT", "TOLGA", "TONİK", "TOPAÇ", "TOPAL", "TORBA", "TÜNEL", "UÇMAK", "UZMAN", "ÜCRET",
        "VAPUR", "VATAN", "VİDEO", "VİŞNE", "VÜCUT", "YALAN", "YANIT", "YARIN", "YAŞAM", "YATAK",
        "YAVAŞ", "YAZAR", "YEMEK", "YEŞİL", "YILAN", "YİĞİT", "YOKUŞ", "YOLCU", "YORUM", "YUNUS",
        "YÜREK", "YÜZÜK", "ZAFER", "ZAMAN", "ZEBRA", "RESMİ", "REYON", "REZİL", "RİMEL", "RİTİM",
        "ROKET", "ROSTO", "ROZET", "RÖGAR", "RUBLE", "RUGAN", "RUHLU", "RULET", "RUMUZ", "RUTİN",
        "RÜTBE", "DARBE", "DİREN", "BELLİ"
    ],
    6: [
        "ADALET", "AKBABA", "AKRABA", "ANANAS", "ANKARA", "ANTİKA", "ARALIK", "ARTİST", "ASFALT", "ATELYE",
        "AVUKAT", "BADANA", "BALİNA", "BALKON", "BARDAK", "BAŞARI", "BAŞKAN", "BAYKUŞ", "BAYRAK", "BEDAVA",
        "BENZİN", "BİFTEK", "BİKİNİ", "BİLGİN", "BODRUM", "BONCUK", "BOYNUZ", "BROŞÜR", "BULGUR", "BULVAR",
        "BÜLBÜL", "CAMBAZ", "CENNET", "CERRAH", "CEYLAN", "CİVCİV", "ÇAKMAK", "ÇARŞAF", "ÇAVDAR", "ÇELENK",
        "ÇİFTÇİ", "ÇİĞDEM", "ÇİRKİN", "DAKİKA", "DEFİNE", "DEPREM", "DERNEK", "DESTAN", "DEVRİM", "DİKKAT",
        "DOKTOR", "DOLMUŞ", "DÜRÜST", "DÜŞMAN", "ECZANE", "EFSANE", "EĞİTİM", "ELBİSE", "EMEKLİ", "ENERJİ",
        "ENİŞTE", "ERİŞTE", "FATURA", "FIRSAT", "FİNCAN", "FUTBOL", "GALERİ", "GARSON", "GAZETE", "GEÇMİŞ",
        "GERÇEK", "GOFRET", "GÖZLÜK", "GRAFİK", "GURBET", "GÜMRÜK", "GÜNDÜZ", "HARİKA", "HARİTA", "HASRET",
        "HATIRA", "HAYVAN", "HAZİNE", "HEDİYE", "HERKES", "HEYKEL", "HIRSIZ", "HİKAYE", "HİZMET", "HORTUM",
        "IZGARA", "İÇECEK", "İLİŞKİ", "İNŞAAT", "İSKELE", "İŞARET", "KADİFE", "KALİTE", "KALKAN", "KAMERA",
        "KANTİN", "KAPLAN", "KAPTAN", "KARDEŞ", "KARPUZ", "KARTAL", "KASABA", "KAYISI", "KAYMAK", "KEKLİK",
        "KELİME", "KIBRIS", "KİBRİT", "KLAVYE", "KOLTUK", "KOMEDİ", "KONSER", "KORSAN", "KOVBOY", "KRAVAT",
        "KUMSAL", "KURBAN", "KÜLTÜR", "KÜNEFE", "LAHANA", "LASTİK", "LAVABO", "LEOPAR", "LEYLEK", "LEZZET",
        "MACERA", "MAĞARA", "MAĞAZA", "MAKİNE", "MAKYAJ", "MANKEN", "MARKET", "MAYMUN", "MEKTUP", "MELODİ",
        "MENDİL", "MERCAN", "MERKEZ", "MERMER", "MERSİN", "MESAFE", "MESLEK", "MEVSİM", "MEYDAN", "MİLYON",
        "MİNARE", "MİNDER", "MODERN", "MUCİZE", "MUSLUK", "MUTFAK", "NORMAL", "NUMARA", "OTOBÜS", "OYUNCU",
        "ÖNEMLİ", "PAHALI", "PANCAR", "PARFÜM", "PARMAK", "PATRON", "PEKMEZ", "PETROL", "PEYNİR", "PIRASA",
        "PİJAMA", "PİKNİK", "PİYANO", "POĞAÇA", "PUSULA", "REÇETE", "REKLAM", "RESSAM", "RÜZGAR", "SAĞLIK",
        "SALATA", "SANAYİ", "SANDIK", "SARHOŞ", "SEÇKİN", "SEMBOL", "SERVİS", "SESSİZ", "SEVİNÇ", "SİNEMA",
        "SİSTEM", "SOHBET", "SONSUZ", "SOSYAL", "SPORCU", "STÜDYO", "SULTAN", "SÜNGER", "SÜRÜCÜ", "SÜTLAÇ",
        "ŞALGAM", "ŞELALE", "ŞEYTAN", "ŞİMŞEK", "ŞİRKET", "ŞİŞMAN", "ŞÖMİNE", "TABELA", "TABLET", "TAHMİN",
        "TAKSİT", "TAKVİM", "TARÇIN", "TAVŞAN", "TEBRİK", "TEDAVİ", "TEKLİF", "TEKNİK", "TEKRAR", "TEMBEL",
        "TERAZİ", "TERLİK", "TESLİM", "TEZGAH", "TIRNAK", "TİMSAH", "TOPLUM", "TOPRAK", "TRAFİK", "TRİBÜN",
        "TURİST", "TÜRKÇE", "ULAŞIM", "UZAYLI", "ÜÇÜNCÜ", "ÜRETİM", "ÜZÜNTÜ", "VAMPİR", "VARLIK", "VİCDAN",
        "VİTRİN", "VOLKAN", "YALNIZ", "YANGIN", "YANLIŞ", "YAPRAK", "YARDIM", "YASTIK", "YILDIZ", "YOĞURT",
        "YORGAN", "YORGUN", "YÜKSEK", "YÜZÜCÜ", "YÜZYIL", "ZENGİN", "ZEYTİN", "ZİNCİR", "ZÜMRÜT", "ZÜRAFA"
    ],
    7: [
        "ADAPTÖR", "AĞIRLIK", "AKADEMİ", "AKROBAT", "AKUSTİK", "ALMANYA", "AMBALAJ", "AMERİKA", "ANADOLU", "ANAYASA",
        "ANLAYIŞ", "ANTALYA", "ARKADAŞ", "ARMAĞAN", "ASANSÖR", "ASİSTAN", "ASPİRİN", "ATASÖZÜ", "AVANTAJ", "AYRINTI",
        "BAHARAT", "BAKLAVA", "BAKTERİ", "BALIKÇI", "BANKACI", "BASAMAK", "BAŞKENT", "BAŞVURU", "BATARYA", "BERABER",
        "BEREKET", "BEZELYE", "BİLANÇO", "BİLEZİK", "BİLİŞİM", "BONFİLE", "BULMACA", "BUZDAĞI", "BÜYÜTEÇ", "CANAVAR",
        "CEMİYET", "CESARET", "CEZAEVİ", "CİNAYET", "ÇARESİZ", "ÇAYHANE", "ÇEKİRGE", "ÇEKMECE", "ÇEŞİTLİ", "ÇİÇEKÇİ",
        "ÇİZELGE", "DANIŞMA", "DAVETLİ", "DEĞERLİ", "DEMİRCİ", "DENEYİM", "DENİZCİ", "DEŞİFRE", "DİJİTAL", "DİNAMİK",
        "DİNAMİT", "DİPLOMA", "DİYALOG", "DOKTORA", "DOLUNAY", "DOMATES", "DONANIM", "DOSTLUK", "DURUŞMA", "DÜŞÜNCE",
        "DÜZENLİ", "EĞİTİCİ", "EĞLENCE", "EHLİYET", "EKİPMAN", "EKOLOJİ", "EKONOMİ", "ELDİVEN", "ELEMENT", "EMLAKÇI",
        "EMNİYET", "ENGELLİ", "ENGİNAR", "ENSTİTÜ", "EROZYON", "ERZURUM", "EŞİTLİK", "EVLİLİK", "FABRİKA", "FAKÜLTE",
        "FANATİK", "FANTEZİ", "FASULYE", "FELSEFE", "FENOMEN", "FERİBOT", "FIRTINA", "FISILTI", "FİLDİŞİ", "FİLOZOF",
        "FOLKLOR", "FRAGMAN", "FRANSIZ", "GALAKSİ", "GANİMET", "GARANTİ", "GEBELİK", "GELENEK", "GENÇLİK", "GENETİK",
        "GEZEGEN", "GIRTLAK", "GİRİŞİM", "GİZEMLİ", "GÖKTAŞI", "GÖKYÜZÜ", "GÖNÜLLÜ", "GÖREVLİ", "GÖRÜNTÜ", "GÖSTERİ",
        "GÜLÜCÜK", "GÜRÜLTÜ", "GÜVENLİ", "GÜVERTE", "HABERCİ", "HAKARET", "HAKİKAT", "HAREKET", "HEMŞİRE", "HEYECAN",
        "HİKAYE", "HOLDİNG", "HOŞGÖRÜ", "HUKUKÇU", "HÜKÜMET", "IHLAMUR", "ISPANAK", "İHRACAT", "İHTİMAL", "İHTİYAÇ",
        "İKTİDAR", "İKTİSAT", "İLKOKUL", "İMTİHAN", "İNDİRİM", "İNGİLİZ", "İNTİKAM", "İSKELET", "İSPANYA", "İSTİKLAL",
        "İŞKEMBE", "İŞKENCE", "İŞLETME", "İTTİFAK", "İYİMSER", "İZMARİT", "JAPONYA", "JELATİN", "JENERİK", "JEOLOJİ",
        "KABAHAT", "KABURGA", "KADAYIF", "KAHVECİ", "KALAMAR", "KAMİYON", "KANARYA", "KANGURU", "KAPLICA", "KAPÜŞON",
        "KARAGÖZ", "KARAKOL", "KARAMEL", "KARAVAN", "KARINCA", "KARİDES", "KARİZMA", "KASIRGA", "KATALOG", "KATLİAM",
        "KAVANOZ", "KAYSERİ", "KEBAPÇI", "KEFALET", "KEMENÇE", "KERESTE", "KESTANE", "KILAVUZ", "KIRMIZI", "KISKANÇ",
        "KIYAFET", "KIYAMET", "KIZAMIK", "KIZILAY", "KİFAYET", "KİRALIK", "KİREMİT", "KİŞİSEL", "KİŞİLİK", "KİTAPÇI",
        "KLARNET", "KOCAMAN", "KOKOREÇ", "KOKTEYL", "KOLONYA", "KOMANDO", "KOMİSER", "KOMUTAN", "KONFETİ", "KONTROL",
        "KORİDOR", "KORKUNÇ", "KOZALAK", "KRALİÇE", "KRİSTAL", "KUMANDA", "KUMBARA", "KUNDURA", "KURDELA", "KUYUMCU",
        "KÜRESEL"
    ]
};

function initCuratedDictionary() {
    for (const len of [4, 5, 6, 7]) {
        const seen = new Set();
        for (const raw of CURATED_WORDS[len]) {
            const w = toTurkishUpper(raw);
            if (w.length === len && TR_REGEX.test(w)) {
                VALID_DICTIONARY[len].add(w);
                if (!seen.has(w)) {
                    seen.add(w);
                    TARGET_POOLS[len].push(w);
                }
            }
        }
    }
}

initCuratedDictionary();

async function loadExtendedDictionary() {
    // 30.000 - 40.000+ kelimelik geniş doğrulama havuzu için 4 Türkçe sözlük kaynağı
    // NOT: Bu kelimeler SADECE tahmin doğrulamaya (VALID_DICTIONARY) eklenir, soru havuzuna (TARGET_POOLS) karışmaz.
    const urls = [
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/ortak_kelimeler.txt',
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/kelimeler.txt',
        'https://raw.githubusercontent.com/mertemin/turkish-word-list/master/words.txt',
        'https://raw.githubusercontent.com/CanNuhlar/Turkce-Kelime-Listesi/master/turkce_kelime_listesi.txt'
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
    console.log(`📚 ${loadedSources} Türkçe sözlük kaynağı birleştirildi. Toplam doğrulama kelimesi: ${totalWords}`);
}

const STEP_PRIZES = { 4: 1000, 5: 2000, 6: 3500, 7: 5000 };

// ============================================================================
// VERİTABANI (MONGODB + BELLEK İÇİ YEDEK)
// ============================================================================
let mongoConnected = false;

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true },
    isAdmin: { type: Boolean, default: false },
    gamesPlayed: { type: Number, default: 0 },
    wins: { type: Number, default: 0 },
    wordsSolvedTotal: { type: Number, default: 0 },
    wordsSolved4: { type: Number, default: 0 },
    wordsSolved5: { type: Number, default: 0 },
    wordsSolved6: { type: Number, default: 0 },
    wordsSolved7: { type: Number, default: 0 },
    wrongAttempts: { type: Number, default: 0 },
    loginCount: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    loginHistory: { type: [Date], default: [] },
    solvedEvents: { type: [{ at: Date, len: Number }], default: [] },
    rushScores: { type: [{ at: Date, len: Number, score: Number }], default: [] }
}, { timestamps: true });

const UserModel = mongoose.models.User || mongoose.model('User', userSchema);
const memoryUsers = new Map();

function hashPassword(password) {
    return crypto.createHash('sha256').update(password + JWT_SECRET).digest('hex');
}

function createToken(username) {
    const payload = Buffer.from(JSON.stringify({ username, iat: Date.now() })).toString('base64url');
    const sig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

function verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
    if (sig !== expected) return null;
    try {
        return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch (e) {
        return null;
    }
}

function sanitizeUser(u) {
    if (!u) return null;
    return {
        username: u.username,
        isAdmin: Boolean(u.isAdmin),
        gamesPlayed: u.gamesPlayed || 0,
        wins: u.wins || 0,
        wordsSolvedTotal: u.wordsSolvedTotal || 0,
        wordsSolved4: u.wordsSolved4 || 0,
        wordsSolved5: u.wordsSolved5 || 0,
        wordsSolved6: u.wordsSolved6 || 0,
        wordsSolved7: u.wordsSolved7 || 0,
        wrongAttempts: u.wrongAttempts || 0,
        loginCount: u.loginCount || 0,
        lastLoginAt: u.lastLoginAt || null,
        loginHistory: Array.isArray(u.loginHistory) ? u.loginHistory.slice(0, 20) : []
    };
}

async function getUserByUsername(username) {
    if (!username) return null;
    const key = username.toLowerCase();
    if (mongoConnected) {
        return UserModel.findOne({ username: new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    }
    return memoryUsers.get(key) || null;
}

async function getAllUsers() {
    if (mongoConnected) {
        return UserModel.find({}).lean();
    }
    return Array.from(memoryUsers.values());
}

async function saveUserStats(username, updates = {}) {
    if (!username) return null;
    const user = await getUserByUsername(username);
    if (!user) return null;

    if (updates.gamesPlayedInc) user.gamesPlayed = (user.gamesPlayed || 0) + updates.gamesPlayedInc;
    if (updates.winsInc) user.wins = (user.wins || 0) + updates.winsInc;
    if (updates.wrongInc) user.wrongAttempts = (user.wrongAttempts || 0) + updates.wrongInc;
    if (updates.solvedLen) {
        const len = Number(updates.solvedLen);
        user.wordsSolvedTotal = (user.wordsSolvedTotal || 0) + 1;
        if (len === 4) user.wordsSolved4 = (user.wordsSolved4 || 0) + 1;
        if (len === 5) user.wordsSolved5 = (user.wordsSolved5 || 0) + 1;
        if (len === 6) user.wordsSolved6 = (user.wordsSolved6 || 0) + 1;
        if (len === 7) user.wordsSolved7 = (user.wordsSolved7 || 0) + 1;
        if (!Array.isArray(user.solvedEvents)) user.solvedEvents = [];
        user.solvedEvents.push({ at: new Date(), len });
        if (user.solvedEvents.length > 500) user.solvedEvents = user.solvedEvents.slice(-500);
    }

    if (mongoConnected && typeof user.save === 'function') {
        await user.save();
    }
    return user;
}

function getPeriodCutoff(period) {
    const now = Date.now();
    if (period === 'week') return now - 7 * 24 * 60 * 60 * 1000;
    if (period === 'month') return now - 30 * 24 * 60 * 60 * 1000;
    return 0;
}

// ============================================================================
// HTTP AUTH MIDDLEWARE
// ============================================================================
async function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const decoded = verifyToken(token);
    if (!decoded) return res.status(401).json({ error: 'Yetkisiz erişim.' });
    const user = await getUserByUsername(decoded.username);
    if (!user) return res.status(401).json({ error: 'Kullanıcı bulunamadı.' });
    req.user = user;
    next();
}

// ============================================================================
// REST API UÇ NOKTALARI
// ============================================================================
app.post('/api/register', async (req, res) => {
    try {
        const username = String(req.body.username || '').trim();
        const password = String(req.body.password || '');
        if (username.length < 3 || username.length > 16) {
            return res.status(400).json({ error: 'Kullanıcı adı 3-16 karakter olmalıdır.' });
        }
        if (password.length < 4) {
            return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
        }

        const existing = await getUserByUsername(username);
        if (existing) {
            return res.status(400).json({ error: 'Bu kullanıcı adı zaten alınmış.' });
        }

        const allUsers = await getAllUsers();
        const isFirstUser = allUsers.length === 0 || username.toLowerCase() === 'tolga';
        const now = new Date();

        const userData = {
            username,
            passwordHash: hashPassword(password),
            isAdmin: isFirstUser,
            gamesPlayed: 0,
            wins: 0,
            wordsSolvedTotal: 0,
            wordsSolved4: 0,
            wordsSolved5: 0,
            wordsSolved6: 0,
            wordsSolved7: 0,
            wrongAttempts: 0,
            loginCount: 1,
            lastLoginAt: now,
            loginHistory: [now],
            solvedEvents: [],
            rushScores: []
        };

        let saved;
        if (mongoConnected) {
            saved = await UserModel.create(userData);
        } else {
            memoryUsers.set(username.toLowerCase(), userData);
            saved = userData;
        }

        const token = createToken(saved.username);
        res.json({ token, user: sanitizeUser(saved) });
    } catch (err) {
        res.status(500).json({ error: 'Kayıt sırasında hata oluştu.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const username = String(req.body.username || '').trim();
        const password = String(req.body.password || '');
        const user = await getUserByUsername(username);
        if (!user || user.passwordHash !== hashPassword(password)) {
            return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
        }

        const now = new Date();
        user.loginCount = (user.loginCount || 0) + 1;
        user.lastLoginAt = now;
        if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
        user.loginHistory.unshift(now);
        if (user.loginHistory.length > 30) user.loginHistory = user.loginHistory.slice(0, 30);

        if (mongoConnected && typeof user.save === 'function') {
            await user.save();
        }

        const token = createToken(user.username);
        res.json({ token, user: sanitizeUser(user) });
    } catch (err) {
        res.status(500).json({ error: 'Giriş sırasında hata oluştu.' });
    }
});

app.get('/api/me', authMiddleware, (req, res) => {
    res.json({ user: sanitizeUser(req.user) });
});

app.get('/api/check-word', (req, res) => {
    const raw = String(req.query.word || '').trim();
    const w = toTurkishUpper(raw);
    if (w.length < 4 || w.length > 7) return res.json({ valid: false });
    return res.json({ valid: VALID_DICTIONARY[w.length].has(w) });
});

app.post('/api/rush-score', authMiddleware, async (req, res) => {
    try {
        const wordLength = Number(req.body.wordLength);
        const score = Number(req.body.score);
        if (![4, 5, 6, 7].includes(wordLength) || !Number.isFinite(score) || score <= 0) {
            return res.status(400).json({ error: 'Geçersiz skor.' });
        }
        const user = req.user;
        if (!Array.isArray(user.rushScores)) user.rushScores = [];
        user.rushScores.push({ at: new Date(), len: wordLength, score: Math.floor(score) });
        if (user.rushScores.length > 300) user.rushScores = user.rushScores.slice(-300);
        if (mongoConnected && typeof user.save === 'function') {
            await user.save();
        }
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: 'Skor kaydedilemedi.' });
    }
});

app.get('/api/rush-best', authMiddleware, (req, res) => {
    const len = Number(req.query.len) || 4;
    const scores = Array.isArray(req.user.rushScores) ? req.user.rushScores : [];
    const best = scores
        .filter(s => Number(s.len) === len)
        .reduce((max, s) => Math.max(max, Number(s.score) || 0), 0);
    res.json({ bestScore: best });
});

app.get('/api/leaderboard/general', async (req, res) => {
    try {
        const period = String(req.query.period || 'week');
        const cutoff = getPeriodCutoff(period);
        const users = await getAllUsers();

        const ranking = users.map(u => {
            const totalAllTime = u.wordsSolvedTotal || 0;
            let score = totalAllTime;
            if (period !== 'all') {
                const evs = Array.isArray(u.solvedEvents) ? u.solvedEvents : [];
                score = evs.filter(e => new Date(e.at).getTime() >= cutoff).length;
            }
            return {
                username: u.username,
                score,
                totalAllTime
            };
        })
            .filter(item => item.score > 0)
            .sort((a, b) => b.score - a.score || b.totalAllTime - a.totalAllTime)
            .slice(0, 50);

        res.json({ ranking });
    } catch (err) {
        res.status(500).json({ ranking: [] });
    }
});

app.get('/api/leaderboard/rush', async (req, res) => {
    try {
        const period = String(req.query.period || 'week');
        const len = Number(req.query.len) || 4;
        const cutoff = getPeriodCutoff(period);
        const users = await getAllUsers();

        const ranking = users.map(u => {
            const list = Array.isArray(u.rushScores) ? u.rushScores : [];
            const best = list
                .filter(s => Number(s.len) === len && (period === 'all' || new Date(s.at).getTime() >= cutoff))
                .reduce((max, s) => Math.max(max, Number(s.score) || 0), 0);
            return { username: u.username, score: best };
        })
            .filter(item => item.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 50);

        res.json({ ranking });
    } catch (err) {
        res.status(500).json({ ranking: [] });
    }
});

app.get('/api/admin/overview', authMiddleware, async (req, res) => {
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Admin yetkisi gerekli.' });
    const users = await getAllUsers();
    const dictionaryCount =
        VALID_DICTIONARY[4].size +
        VALID_DICTIONARY[5].size +
        VALID_DICTIONARY[6].size +
        VALID_DICTIONARY[7].size;

    const roomList = Array.from(rooms.values()).map(r => ({
        roomCode: r.roomCode,
        status: r.status,
        gameMode: r.gameMode,
        players: r.players.map(p => ({ username: p.username, matchScore: p.matchScore }))
    }));

    res.json({
        users: users.map(sanitizeUser),
        rooms: roomList,
        dictionaryCount
    });
});

app.delete('/api/admin/rooms/:code', authMiddleware, (req, res) => {
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Admin yetkisi gerekli.' });
    const code = String(req.params.code || '').trim();
    const room = rooms.get(code);
    if (room) {
        if (room.timerId) clearInterval(room.timerId);
        if (room.revealTimeoutId) clearTimeout(room.revealTimeoutId);
        io.to(code).emit('opponent_left', 'Oda admin tarafından kapatıldı.');
        rooms.delete(code);
    }
    res.json({ ok: true });
});

app.post('/api/admin/set-role', authMiddleware, async (req, res) => {
    if (!req.user.isAdmin) return res.status(403).json({ error: 'Admin yetkisi gerekli.' });
    const targetUsername = String(req.body.username || '').trim();
    const isAdmin = Boolean(req.body.isAdmin);
    const target = await getUserByUsername(targetUsername);
    if (!target) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    target.isAdmin = isAdmin;
    if (mongoConnected && typeof target.save === 'function') {
        await target.save();
    }
    res.json({ ok: true });
});

// ============================================================================
// OYUN MANTIĞI & SOCKET.IO
// ============================================================================
const rooms = new Map();
const socketToRoom = new Map();

function generateRoomCode() {
    let code = '';
    do {
        code = String(Math.floor(100000 + Math.random() * 900000));
    } while (rooms.has(code));
    return code;
}

function evaluateGuess(guess, target) {
    const len = target.length;
    const result = new Array(len).fill('absent');
    const freq = {};
    for (let i = 0; i < len; i++) {
        freq[target[i]] = (freq[target[i]] || 0) + 1;
    }
    for (let i = 0; i < len; i++) {
        if (guess[i] === target[i]) {
            result[i] = 'correct';
            freq[guess[i]]--;
        }
    }
    for (let i = 0; i < len; i++) {
        if (result[i] !== 'correct' && freq[guess[i]] > 0) {
            result[i] = 'present';
            freq[guess[i]]--;
        }
    }
    return result;
}

function pickTargetWord(len, usedSet) {
    const pool = TARGET_POOLS[len] || TARGET_POOLS[5];
    let candidates = pool.filter(w => !usedSet.has(w));
    if (candidates.length === 0) {
        candidates = pool;
    }
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    usedSet.add(chosen);
    return chosen;
}

function getRoomPublicState(room) {
    return {
        roomCode: room.roomCode,
        status: room.status,
        gameMode: room.gameMode,
        wordLengthMode: room.wordLengthMode,
        wordLength: room.wordLength,
        totalRounds: room.totalRounds,
        roundsPlayed: room.roundsPlayed,
        activePlayerIndex: room.activePlayerIndex,
        turnTimeLeft: room.turnTimeLeft,
        isSteal: room.isSteal,
        lockedToOnePlayer: room.lockedToOnePlayer,
        currentQuestionPrize: room.currentQuestionPrize,
        bannerMsg: room.bannerMsg,
        revealedWord: room.revealedWord,
        knownCorrect: room.knownCorrect,
        guesses: room.guesses,
        players: room.players.map(p => ({ username: p.username, matchScore: p.matchScore })),
        playedWords: room.playedWords || [],
        winnerUsername: room.winnerUsername || null,
        rematchRequestedBy: room.rematchRequestedBy || null,
        rematchSettings: room.rematchSettings || null
    };
}

function emitRoomState(room) {
    io.to(room.roomCode).emit('room_state', getRoomPublicState(room));
}

function clearRoomTimers(room) {
    if (room.timerId) {
        clearInterval(room.timerId);
        room.timerId = null;
    }
    if (room.revealTimeoutId) {
        clearTimeout(room.revealTimeoutId);
        room.revealTimeoutId = null;
    }
}

function getRoundLength(room) {
    if (room.gameMode === 'tournament') {
        const r = room.roundsPlayed;
        if (r < 6) return 4;
        if (r < 12) return 5;
        if (r < 16) return 5;
        return 6;
    }
    if (room.wordLengthMode === 'mix') {
        const opts = [4, 5, 6, 7];
        return opts[Math.floor(Math.random() * opts.length)];
    }
    return Number(room.wordLengthMode) || 5;
}

function getRoundPrize(room) {
    if (room.gameMode === 'tournament') {
        const r = room.roundsPlayed;
        if (r < 6) return 1000;
        if (r < 12) return 2000;
        return 3000;
    }
    return 1000;
}

function startTurnTimer(room) {
    if (room.timerId) clearInterval(room.timerId);
    room.turnTimeLeft = room.gameMode === 'shared' ? 15 : 45;
    if (room.isSteal) room.turnTimeLeft = 20;

    room.timerId = setInterval(() => {
        if (room.status !== 'PLAYING') return;
        room.turnTimeLeft -= 1;
        io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });
        if (room.turnTimeLeft <= 0) {
            clearInterval(room.timerId);
            room.timerId = null;
            handleTimeout(room);
        }
    }, 1000);
}

function handleTimeout(room) {
    if (room.status !== 'PLAYING') return;
    if (room.gameMode === 'classic' && !room.isSteal) {
        room.isSteal = true;
        room.activePlayerIndex = room.activePlayerIndex === 0 ? 1 : 0;
        room.bannerMsg = `⏰ SÜRE DOLDU! ÇALMA HAKKI: ${room.players[room.activePlayerIndex].username}`;
        emitRoomState(room);
        startTurnTimer(room);
        return;
    }
    finishRound(room, false, null);
}

function startNewRound(room) {
    clearRoomTimers(room);
    if (room.roundsPlayed >= room.totalRounds) {
        finishMatch(room);
        return;
    }

    const len = getRoundLength(room);
    room.wordLength = len;
    room.currentQuestionPrize = getRoundPrize(room);
    room.targetWord = pickTargetWord(len, room.usedWords);
    room.guesses = [];
    room.knownCorrect = new Array(len).fill(null);
    room.knownCorrect[0] = room.targetWord[0];
    room.isSteal = false;
    room.lockedToOnePlayer = false;
    room.revealedWord = null;
    room.status = 'PLAYING';
    room.activePlayerIndex = room.roundsPlayed % 2;

    const activeName = room.players[room.activePlayerIndex].username;
    room.bannerMsg = `TUR ${room.roundsPlayed + 1}/${room.totalRounds} — SIRA: ${activeName}`;

    emitRoomState(room);
    startTurnTimer(room);
}

async function finishRound(room, solved, winnerIndex) {
    clearRoomTimers(room);
    room.status = 'REVEAL';
    room.revealedWord = room.targetWord;
    room.playedWords.push({ word: room.targetWord, solved });

    if (solved && winnerIndex !== null && room.players[winnerIndex]) {
        const winner = room.players[winnerIndex];
        winner.matchScore += room.currentQuestionPrize;
        room.bannerMsg = `🎉 ${winner.username} BİLDİ! (+${room.currentQuestionPrize.toLocaleString('tr-TR')} ₺) — ${room.targetWord}`;
        const updated = await saveUserStats(winner.username, { solvedLen: room.wordLength });
        if (updated && winner.socketId) {
            io.to(winner.socketId).emit('profile_updated', sanitizeUser(updated));
        }
    } else {
        room.bannerMsg = `❌ BİLEMEDİNİZ! DOĞRU KELİME: ${room.targetWord}`;
    }

    room.roundsPlayed += 1;
    emitRoomState(room);

    room.revealTimeoutId = setTimeout(() => {
        if (rooms.has(room.roomCode)) {
            startNewRound(room);
        }
    }, 3000);
}

async function finishMatch(room) {
    clearRoomTimers(room);
    room.status = 'FINISHED';
    const p0 = room.players[0];
    const p1 = room.players[1];

    let winnerUsername = 'BERABERE';
    if (p0.matchScore > p1.matchScore) winnerUsername = p0.username;
    else if (p1.matchScore > p0.matchScore) winnerUsername = p1.username;

    room.winnerUsername = winnerUsername;
    room.bannerMsg = winnerUsername === 'BERABERE' ? 'MAÇ BERABERE BİTTİ!' : `🏆 KAZANAN: ${winnerUsername}`;

    for (const p of room.players) {
        const updated = await saveUserStats(p.username, {
            gamesPlayedInc: 1,
            winsInc: winnerUsername === p.username ? 1 : 0
        });
        if (updated && p.socketId) {
            io.to(p.socketId).emit('profile_updated', sanitizeUser(updated));
        }
    }

    emitRoomState(room);
}

io.use(async (socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    const decoded = verifyToken(token);
    if (!decoded) return next(new Error('Unauthorized'));
    const user = await getUserByUsername(decoded.username);
    if (!user) return next(new Error('User not found'));
    socket.user = { username: user.username, isAdmin: Boolean(user.isAdmin) };
    next();
});

io.on('connection', (socket) => {
    const username = socket.user.username;

    socket.on('create_room', ({ gameMode, wordLengthMode, totalRounds }) => {
        const prevCode = socketToRoom.get(socket.id);
        if (prevCode) socket.leave(prevCode);

        const roomCode = generateRoomCode();
        const mode = ['classic', 'shared', 'tournament'].includes(gameMode) ? gameMode : 'classic';
        const rounds = mode === 'tournament' ? 20 : Math.min(Math.max(Number(totalRounds) || 6, 2), 20);

        const room = {
            roomCode,
            status: 'WAITING',
            gameMode: mode,
            wordLengthMode: wordLengthMode || '5',
            wordLength: 5,
            totalRounds: rounds,
            roundsPlayed: 0,
            activePlayerIndex: 0,
            turnTimeLeft: 45,
            isSteal: false,
            lockedToOnePlayer: false,
            currentQuestionPrize: 1000,
            targetWord: '',
            usedWords: new Set(),
            guesses: [],
            knownCorrect: [],
            playedWords: [],
            bannerMsg: 'Rakip bekleniyor...',
            revealedWord: null,
            winnerUsername: null,
            rematchRequestedBy: null,
            rematchSettings: null,
            players: [{ username, socketId: socket.id, matchScore: 0 }],
            timerId: null,
            revealTimeoutId: null
        };

        rooms.set(roomCode, room);
        socketToRoom.set(socket.id, roomCode);
        socket.join(roomCode);
        emitRoomState(room);
    });

    socket.on('join_room', ({ roomCode }) => {
        const code = String(roomCode || '').trim();
        const room = rooms.get(code);
        if (!room) {
            socket.emit('room_error', 'Bu kodla bir oda bulunamadı.');
            return;
        }
        if (room.status !== 'WAITING' || room.players.length >= 2) {
            socket.emit('room_error', 'Bu oda dolu veya oyun başlamış.');
            return;
        }
        if (room.players.some(p => p.username.toLowerCase() === username.toLowerCase())) {
            socket.emit('room_error', 'Kendi odana tekrar katılamazsın.');
            return;
        }

        room.players.push({ username, socketId: socket.id, matchScore: 0 });
        socketToRoom.set(socket.id, code);
        socket.join(code);
        startNewRound(room);
    });

    socket.on('submit_guess', async ({ roomCode, guess }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'PLAYING') return;

        const activePlayer = room.players[room.activePlayerIndex];
        if (!activePlayer || activePlayer.username !== username) return;

        const cleanGuess = toTurkishUpper(guess);
        if (cleanGuess.length !== room.wordLength || !TR_REGEX.test(cleanGuess)) return;

        if (room.guesses.some(g => g.word === cleanGuess)) {
            socket.emit('duplicate_guess_warning', `"${cleanGuess}" kelimesini zaten denedin!`);
            return;
        }

        // Sözlük dışı kelime kontrolü: hak yanmadan uyarı ver!
        if (cleanGuess !== room.targetWord && !VALID_DICTIONARY[room.wordLength].has(cleanGuess)) {
            socket.emit('duplicate_guess_warning', `"${cleanGuess}" SÖZLÜKTE YOK! Geçerli bir kelime yaz.`);
            return;
        }

        const statuses = evaluateGuess(cleanGuess, room.targetWord);
        statuses.forEach((st, idx) => {
            if (st === 'correct') room.knownCorrect[idx] = cleanGuess[idx];
        });

        room.guesses.push({ word: cleanGuess, statuses });
        const solved = statuses.every(s => s === 'correct');

        if (solved) {
            await finishRound(room, true, room.activePlayerIndex);
            return;
        }

        const updatedWrong = await saveUserStats(username, { wrongInc: 1 });
        if (updatedWrong && activePlayer.socketId) {
            io.to(activePlayer.socketId).emit('profile_updated', sanitizeUser(updatedWrong));
        }

        if (room.gameMode === 'shared') {
            if (room.guesses.length >= 6) {
                await finishRound(room, false, null);
                return;
            }
            room.activePlayerIndex = room.activePlayerIndex === 0 ? 1 : 0;
            room.bannerMsg = `SIRA: ${room.players[room.activePlayerIndex].username}`;
            emitRoomState(room);
            startTurnTimer(room);
            return;
        }

        // Klasik veya Turnuva modu
        if (room.isSteal) {
            await finishRound(room, false, null);
            return;
        }

        if (room.guesses.length >= 5) {
            room.isSteal = true;
            room.activePlayerIndex = room.activePlayerIndex === 0 ? 1 : 0;
            room.bannerMsg = `🔥 ÇALMA HAKKI: ${room.players[room.activePlayerIndex].username}`;
            emitRoomState(room);
            startTurnTimer(room);
            return;
        }

        emitRoomState(room);
    });

    socket.on('record_solo_event', async ({ solvedLen, wrongCount }) => {
        const updates = {};
        if (solvedLen) updates.solvedLen = Number(solvedLen);
        if (wrongCount) updates.wrongInc = Number(wrongCount);
        const updated = await saveUserStats(username, updates);
        if (updated) {
            socket.emit('profile_updated', sanitizeUser(updated));
        }
    });

    socket.on('request_rematch', ({ roomCode, settings }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'FINISHED') return;
        room.rematchRequestedBy = username;
        room.rematchSettings = settings || null;
        emitRoomState(room);
    });

    socket.on('respond_rematch', ({ roomCode, accept }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'FINISHED') return;
        if (!accept) {
            room.rematchRequestedBy = null;
            room.rematchSettings = null;
            io.to(room.roomCode).emit('rematch_declined', `${username} rövanş teklifini reddetti.`);
            emitRoomState(room);
            return;
        }

        const s = room.rematchSettings;
        if (s) {
            room.gameMode = ['classic', 'shared', 'tournament'].includes(s.gameMode) ? s.gameMode : room.gameMode;
            room.wordLengthMode = s.wordLengthMode || room.wordLengthMode;
            room.totalRounds = room.gameMode === 'tournament' ? 20 : Math.min(Math.max(Number(s.totalRounds) || 6, 2), 20);
        }

        room.roundsPlayed = 0;
        room.usedWords = new Set();
        room.playedWords = [];
        room.winnerUsername = null;
        room.rematchRequestedBy = null;
        room.rematchSettings = null;
        room.players.forEach(p => { p.matchScore = 0; });
        startNewRound(room);
    });

    function handleLeave() {
        const code = socketToRoom.get(socket.id);
        if (!code) return;
        socketToRoom.delete(socket.id);
        const room = rooms.get(code);
        if (!room) return;
        clearRoomTimers(room);
        socket.to(code).emit('opponent_left', `${username} odadan ayrıldı.`);
        rooms.delete(code);
    }

    socket.on('leave_room', handleLeave);
    socket.on('disconnect', handleLeave);
});

// ============================================================================
// SUNUCU BAŞLATMA
// ============================================================================
async function startServer() {
    if (MONGO_URI) {
        try {
            await mongoose.connect(MONGO_URI);
            mongoConnected = true;
            console.log('✅ MongoDB veritabanına başarıyla bağlanıldı!');
        } catch (err) {
            console.error('⚠️ MongoDB bağlantı hatası, bellek içi modda devam ediliyor:', err.message);
        }
    } else {
        console.log('ℹ️ MONGO_URI tanımlı değil, bellek içi (memory) modda çalışılıyor.');
    }

    server.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 Kelime Kapışması Sunucusu http://localhost:${PORT} adresinde çalışıyor!`);
    });

    loadExtendedDictionary();
}

startServer();