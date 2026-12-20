/**
 * ============================================================================
 * KELİME KAPIŞMASI — ONLINE MULTIPLAYER SUNUCUSU (Node.js + Express + Socket.io)
 * ============================================================================
 */

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'kelime_kapismasi_gizli_anahtar_2025';
const MONGODB_URI = process.env.MONGODB_URI || '';
const ADMIN_USERS = new Set([
    'tolga',
    ...(process.env.ADMIN_USERS || '')
        .split(',')
        .map(u => u.trim().toLocaleLowerCase('tr-TR'))
        .filter(Boolean)
]);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let useMongo = false;
const memoryUsers = new Map();

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, trim: true },
    usernameLower: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    wins: { type: Number, default: 0 },
    gamesPlayed: { type: Number, default: 0 },
    wordsSolvedTotal: { type: Number, default: 0 },
    wordsSolved4: { type: Number, default: 0 },
    wordsSolved5: { type: Number, default: 0 },
    wordsSolved6: { type: Number, default: 0 },
    wordsSolved7: { type: Number, default: 0 },
    wrongAttempts: { type: Number, default: 0 },
    isAdmin: { type: Boolean, default: false },
    loginCount: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    loginHistory: { type: [Date], default: [] },
    solvedEvents: { type: [Date], default: [] },
    createdAt: { type: Date, default: Date.now }
});

const UserModel = mongoose.model('User', userSchema);

const rushScoreSchema = new mongoose.Schema({
    username: { type: String, required: true, trim: true },
    usernameLower: { type: String, required: true, lowercase: true, trim: true },
    wordLength: { type: Number, required: true },
    score: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now }
});

const RushScoreModel = mongoose.model('RushScore', rushScoreSchema);
const memoryRushScores = [];

function checkIsAdmin(user) {
    if (!user) return false;
    const lower = (user.username || '').trim().toLocaleLowerCase('tr-TR');
    return Boolean(user.isAdmin || ADMIN_USERS.has(lower));
}

function formatUserStats(user) {
    const gamesPlayed = user.gamesPlayed || 0;
    const wins = user.wins || 0;
    const winRate = gamesPlayed > 0 ? Math.round((wins / gamesPlayed) * 100) : 0;
    return {
        username: user.username,
        isAdmin: checkIsAdmin(user),
        wins,
        gamesPlayed,
        winRate,
        wordsSolvedTotal: user.wordsSolvedTotal || 0,
        wordsSolved4: user.wordsSolved4 || 0,
        wordsSolved5: user.wordsSolved5 || 0,
        wordsSolved6: user.wordsSolved6 || 0,
        wordsSolved7: user.wordsSolved7 || 0,
        wrongAttempts: user.wrongAttempts || 0,
        loginCount: user.loginCount || 0,
        lastLoginAt: user.lastLoginAt || null,
        loginHistory: Array.isArray(user.loginHistory) ? user.loginHistory : []
    };
}

async function recordPlayerStatEvent(username, { solvedLen = 0, wrongCount = 0 } = {}) {
    if (!username || (!solvedLen && !wrongCount)) return null;
    const lower = username.trim().toLowerCase();
    const nowDate = new Date();
    const incObj = {};
    const pushObj = {};
    if (solvedLen >= 4 && solvedLen <= 7) {
        incObj.wordsSolvedTotal = 1;
        incObj[`wordsSolved${solvedLen}`] = 1;
        pushObj.solvedEvents = { $each: [nowDate], $position: 0, $slice: 1000 };
    }
    if (wrongCount > 0) {
        incObj.wrongAttempts = wrongCount;
    }

    if (useMongo) {
        const updateDoc = { $inc: incObj };
        if (Object.keys(pushObj).length > 0) updateDoc.$push = pushObj;
        const updated = await UserModel.findOneAndUpdate(
            { usernameLower: lower },
            updateDoc,
            { new: true }
        );
        return updated ? formatUserStats(updated) : null;
    } else {
        const user = memoryUsers.get(lower);
        if (!user) return null;
        if (incObj.wordsSolvedTotal) {
            user.wordsSolvedTotal = (user.wordsSolvedTotal || 0) + 1;
            const key = `wordsSolved${solvedLen}`;
            user[key] = (user[key] || 0) + 1;
            if (!Array.isArray(user.solvedEvents)) user.solvedEvents = [];
            user.solvedEvents.unshift(nowDate);
            if (user.solvedEvents.length > 1000) user.solvedEvents = user.solvedEvents.slice(0, 1000);
        }
        if (wrongCount > 0) {
            user.wrongAttempts = (user.wrongAttempts || 0) + wrongCount;
        }
        return formatUserStats(user);
    }
}

async function initDatabase() {
    if (!MONGODB_URI) {
        console.log('⚠️ UYARI: MONGODB_URI tanımlı değil. Geçici hafıza modu aktif.');
        return;
    }
    try {
        await mongoose.connect(MONGODB_URI);
        useMongo = true;
        console.log('✅ MongoDB veritabanına başarıyla bağlanıldı!');
    } catch (err) {
        console.error('❌ MongoDB bağlantı hatası:', err.message);
    }
}

const TR_REGEX = /^[ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ]+$/;

function toTurkishUpper(str) {
    return String(str || '').trim().toLocaleUpperCase('tr-TR');
}

const CURATED_WORDS = {
    4: [
        "AÇIK", "ADIM", "AĞAÇ", "AĞIR", "AĞIZ", "AİLE", "AKIL", "AKIN", "ALAN", "ALAY",
        "ALEV", "ALIN", "ALTI", "AMAÇ", "AMCA", "ANNE", "ARAÇ", "ARKA", "ARMA", "ARPA",
        "ARSA", "ARTI", "ARZU", "ASİL", "ASKI", "AŞIK", "ATAK", "ATEŞ", "ATKI", "AVCI",
        "AVLU", "AYAK", "AYAR", "AYAZ", "AYNA", "AYNI", "AYRI", "BABA", "BACA", "BALE",
        "BALO", "BANT", "BATI", "BAYİ", "BELA", "BERE", "BİLE", "BİNA", "BİRA", "BİRİ",
        "BLOK", "BOĞA", "BOKS", "BORÇ", "BORU", "BOYA", "BUĞU", "BURÇ", "BURS", "BÜFE",
        "BÜRO", "BÜYÜ", "CAMİ", "CANİ", "CEFA", "CENK", "CEZA", "CİLA", "CİLT", "CİNS",
        "CİVA", "CUMA", "CÜCE", "ÇABA", "ÇAKI", "ÇALI", "ÇAPA", "ÇARE", "ÇARK", "ÇATI",
        "ÇENE", "ÇETE", "ÇIRA", "ÇITA", "ÇİFT", "ÇİLE", "ÇİNİ", "ÇİVİ", "ÇOĞU", "DADI",
        "DAHA", "DAİM", "DAİR", "DAMA", "DANA", "DANS", "DARI", "DAVA", "DAYI", "DEDE",
        "DEFA", "DEHA", "DELİ", "DENK", "DERE", "DERİ", "DERS", "DERT", "DEVA", "DEVE",
        "DİNÇ", "DİRİ", "DİŞİ", "DİZİ", "DOĞA", "DOĞU", "DOKU", "DOLU", "DOST", "DÖRT",
        "DRAM", "DUBA", "DURU", "DUYU", "DÜET", "EBAT", "EBRU", "ECEL", "EDEP", "EĞİK",
        "EĞİM", "EĞRİ", "EKİM", "EKİN", "EKİP", "EKŞİ", "ELÇİ", "ELDE", "ELEK", "ELEM",
        "ELMA", "EMEK", "EMEL", "EMİN", "EMİR", "ENSE", "ERİK", "ESAS", "ESER", "ESİR",
        "ESKİ", "EŞEK", "EŞİK", "EŞİT", "EŞYA", "ETAP", "ETEK", "ETİK", "ETKİ", "ETLİ",
        "EVET", "EVLİ", "EZAN", "EZGİ", "FAAL", "FAİZ", "FARE", "FARK", "FİDE", "FİLE",
        "FİLM", "FİLO", "FİRE", "FOYA", "FUAR", "FÜZE", "GALA", "GAYE", "GAZİ", "GECE",
        "GEMİ", "GENÇ", "GERİ", "GEZİ", "GIDA", "GİBİ", "GİŞE", "HACI", "HADİ", "HAİN",
        "HALA", "HALE", "HALI", "HALK", "HANE", "HANİ", "HARÇ", "HARF", "HATA", "HAVA",
        "HECE", "HİBE", "HİLE", "HOBİ", "HOCA", "ILIK", "IŞIK", "IŞIN", "İADE", "İCAT",
        "İCRA", "İÇİN", "İÇKİ", "İÇLİ", "İDAM", "İĞNE", "İKİZ", "İKNA", "İLAÇ", "İLAN",
        "İLÇE", "İLGİ", "İLİK", "İLİM", "İLKE", "İMAJ", "İMAL", "İMAM", "İMAN", "İMAR",
        "İMZA", "İNAT", "İNCE", "İNCİ", "İNİŞ", "İPEK", "İSİM", "İŞTE", "İZİN", "JANT",
        "JEST", "KABA", "KADI", "KAFA", "KAFE", "KALE", "KALP", "KAMA", "KAMU", "KAPI",
        "KARA", "KARE", "KARI", "KART", "KASA", "KASE", "KASK", "KATI", "KAYA", "KAZA",
        "KAZI", "KEÇİ", "KEDİ", "KENT", "KERE", "KESE", "KİLO", "KİRA", "KİŞİ", "KİVİ",
        "KLİP", "KOCA", "KOKU", "KOLA", "KOLİ", "KONU", "KORU", "KOŞU", "KOTA", "KOVA",
        "KOYU", "KOZA", "KÖLE", "KÖSE", "KÖŞE", "KÖTÜ", "KRAL", "KREM", "KREŞ", "KRİZ",
        "KULE", "KULP", "KURU", "KUTU", "KUYU", "KUZU", "KÜFE", "KÜME", "KÜPE", "KÜRE",
        "KÜRK", "LALE", "LEKE", "LİRA", "LİSE", "LOBİ", "LÜKS", "MAAŞ", "MAÇA", "MALA",
        "MARŞ", "MART", "MASA", "MAŞA", "MAVİ", "MAYA", "MENÜ", "MERT", "MEŞE", "MEZE",
        "MİDE", "MİNİ", "MODA", "MOLA", "MÜZE", "NANE", "NEŞE", "NİCE", "NİNE", "NOTA",
        "OBUR", "OCAK", "ODAK", "ODUN", "OĞUL", "OKUL", "OKUR", "OLAY", "OLGU", "OLTA",
        "OLUK", "OMUZ", "ONAY", "ONUR", "ORAN", "ORDU", "ORTA", "ORUÇ", "OTEL", "OTUZ",
        "OYMA", "OYSA", "OYUN", "OZAN", "OZON", "ÖDEM", "ÖDEV", "ÖDÜL", "ÖFKE", "ÖĞLE",
        "ÖKÜZ", "ÖLÇÜ", "ÖLÜM", "ÖMÜR", "ÖNCE", "ÖNCÜ", "ÖNEM", "ÖRGÜ", "ÖRTÜ", "ÖVGÜ",
        "ÖYKÜ", "ÖYLE", "ÖZEL", "ÖZEN", "ÖZET", "ÖZGE", "ÖZLÜ", "ÖZNE", "ÖZÜR", "PAÇA",
        "PANO", "PARA", "PARK", "PAŞA", "PATİ", "PEKİ", "PERİ", "PİDE", "PİPO", "PİRE",
        "PLAN", "PLAJ", "PLAK", "POST", "PUAN", "PUMA", "PUSU", "PÜRE", "RAKI", "RAST",
        "RAZI", "REİS", "RENK", "RİCA", "RİSK", "ROKA", "ROTA", "RULO", "RÜYA", "SAAT",
        "SADE", "SAHA", "SALI", "SARA", "SARI", "SAYA", "SAYI", "SEDA", "SEFA", "SEMA",
        "SEMT", "SENE", "SERA", "SERİ", "SERT", "SIRA", "SIVA", "SIVI", "SIZI", "SİTE",
        "SKOR", "SOBA", "SODA", "SOFA", "SORU", "SOYA", "SPOR", "STOK", "SULU", "SÜRE",
        "SÜRÜ", "ŞAİR", "ŞAKA", "ŞANS", "ŞARJ", "ŞARK", "ŞART", "ŞATO", "ŞİFA", "ŞİİR",
        "ŞİKE", "ŞİŞE", "ŞORT", "ŞUBE", "TABU", "TAHT", "TAKI", "TANE", "TARZ", "TASA",
        "TAVA", "TAZE", "TEPE", "TERS", "TEST", "TİRE", "TOKA", "TÖRE", "TREN", "TURP",
        "TÜRK", "UÇAK", "UÇUŞ", "UFAK", "UĞUR", "ULUS", "UMUT", "USTA", "USUL", "UYDU",
        "UYKU", "UYUM", "UYUZ", "UZAK", "UZAY", "UZUN", "ÜÇÜZ", "ÜLKE", "ÜLKÜ", "ÜMİT",
        "ÜNLÜ", "ÜRÜN", "ÜVEY", "ÜZÜM", "VADE", "VADİ", "VAKA", "VALE", "VALİ", "VANA",
        "VAZO", "VEDA", "VEFA", "VELİ", "VERİ", "VİDA", "VİNÇ", "VİZE", "YAKA", "YALI",
        "YAMA", "YAPI", "YARA", "YARI", "YASA", "YAŞA", "YAYA", "YAZI", "YEDİ", "YENİ",
        "YURT", "YUVA", "YÜCE", "ZAAF", "ZAYI", "ZEKA", "ZEKİ", "ZEVK", "ZIRH", "ZİRA"
    ],
    5: [
        "ABONE", "ACEMİ", "ACILI", "ADRES", "AHLAK", "AHŞAP", "AİDAT", "AJANS", "AKREP",
        "AKŞAM", "AKTİF", "ALARM", "ALBAY", "ALBÜM", "ALÇAK", "ALICI", "ALKIŞ", "ALTIN",
        "AMBAR", "AMPUL", "ANCAK", "ANKET", "ANLAM", "ANONS", "ANTİK", "APTAL", "ARABA",
        "ARAZİ", "ARIZA", "ARMUT", "ARSIZ", "ARŞİV", "ARTIK", "ARTIŞ", "ASKER", "ASLAN",
        "ASTAR", "ASTIM", "AŞAĞI", "ATLAS", "ATLET", "AVANS", "AVİZE", "AYLIK", "AYRAN",
        "AYRIM", "BADEM", "BAĞCI", "BAĞIŞ", "BAĞLI", "BAHAR", "BAHÇE", "BAHİS", "BAKAN",
        "BAKIR", "BAKIŞ", "BALIK", "BALON", "BALTA", "BAMYA", "BANKA", "BANYO", "BARAJ",
        "BARAK", "BARIŞ", "BARUT", "BASIN", "BASKI", "BAŞAK", "BAŞKA", "BATAK", "BATIK",
        "BAYAT", "BAYIR", "BEBEK", "BEDEL", "BEDEN", "BEKAR", "BEKÇİ", "BELGE", "BELKİ",
        "BELLİ", "BERAT", "BESİN", "BESTE", "BEŞİK", "BETER", "BETON", "BEYAN", "BEYAZ",
        "BEYİN", "BİBER", "BİÇİM", "BİDON", "BİLEK", "BİLET", "BİLGE", "BİLGİ", "BİLİM",
        "BİNEK", "BİRAZ", "BİRİM", "BİTKİ", "BOĞAZ", "BOMBA", "BORSA", "BOYUN", "BOYUT",
        "BÖCEK", "BÖLGE", "BÖLÜM", "BÖREK", "BRONZ", "BUÇUK", "BUHAR", "BULGU", "BULUT",
        "BURCU", "BURUN", "BUTİK", "BUZLU", "BÜTÇE", "BÜTÜN", "BÜYÜK", "CACIK", "CADDE",
        "CAHİL", "CAMCI", "CANLI", "CAZİP", "CEPHE", "CESET", "CESUR", "CEVAP", "CEVİZ",
        "CİDDİ", "CİĞER", "CİHAN", "CİHAZ", "CİLVE", "CİMRİ", "CİRİT", "CİSİM", "CİVAR",
        "COŞKU", "CÜMLE", "ÇABUK", "ÇADIR", "ÇAĞRI", "ÇAKAL", "ÇAKIL", "ÇAKIR", "ÇALGI",
        "ÇAMUR", "ÇANAK", "ÇANTA", "ÇAPUT", "ÇARIK", "ÇARPI", "ÇARŞI", "ÇATAL", "ÇAYCI",
        "ÇAYIR", "ÇEHRE", "ÇEKİÇ", "ÇEKİM", "ÇELİK", "ÇEMEN", "ÇEŞİT", "ÇEŞME", "ÇETİN",
        "ÇEVİK", "ÇEVRE", "ÇEYİZ", "ÇIKAR", "ÇIKIŞ", "ÇINAR", "ÇIRAK", "ÇİÇEK", "ÇİFTE",
        "ÇİLEK", "ÇİMEN", "ÇİNKO", "ÇİZGİ", "ÇİZİM", "ÇİZME", "ÇOBAN", "ÇOCUK", "ÇOKÇA",
        "ÇORAP", "ÇORBA", "ÇÖKÜŞ", "ÇÖREK", "ÇÖZÜM", "ÇUBUK", "ÇUKUR", "ÇUVAL", "ÇÜRÜK",
        "DAĞCI", "DAHİL", "DAİMA", "DAİRE", "DALAK", "DALGA", "DAMAK", "DAMAR", "DAMAT",
        "DAMGA", "DAMLA", "DARBE", "DAVET", "DAVUL", "DAYAK", "DEFNE", "DEĞER", "DEĞİL",
        "DEKOR", "DELİK", "DELİL", "DEMET", "DEMİR", "DENEY", "DENGE", "DENİZ", "DERGİ",
        "DERİN", "DERYA", "DESEN", "DESTE", "DETAY", "DEVAM", "DEVİR", "DEVRE", "DEYİM",
        "DİKEN", "DİKEY", "DİKİŞ", "DİLEK", "DİLİM", "DİREK", "DİREN", "DİRİM", "DİSKO",
        "DİŞÇİ", "DİŞLİ", "DİVAN", "DİYAR", "DİYET", "DİZEL", "DİZGİ", "DİZİM", "DOĞAL",
        "DOĞAN", "DOĞRU", "DOĞUM", "DOĞUŞ", "DOKUZ", "DOLAP", "DOLAR", "DOLAY", "DOLGU",
        "DOLMA", "DOMUZ", "DONUK", "DORUK", "DOSYA", "DÖKÜM", "DÖNEM", "DÖNER", "DÖNGÜ",
        "DÖNÜŞ", "DÖŞEK", "DÖVİZ", "DÖVME", "DÖVÜŞ", "DRAMA", "DUMAN", "DURAK", "DURUM",
        "DURUŞ", "DUVAK", "DUVAR", "DUYAR", "DUYGU", "DÜDÜK", "DÜĞME", "DÜĞÜM", "DÜĞÜN",
        "DÜMEN", "DÜNYA", "DÜRÜM", "DÜŞÜK", "DÜŞÜN", "DÜŞÜŞ", "DÜZEN", "DÜZEY", "EBEDİ",
        "EDEBİ", "EGZOZ", "EJDER", "EKLEM", "EKMEK", "EKRAN", "EKSEN", "EKSİK", "ELMAS",
        "EMLAK", "EMSAL", "ENDER", "ENFES", "ENGEL", "ENGİN", "ENKAZ", "ERDEM", "ERGEN",
        "ERKEK", "ERKEN", "ERZAK", "ESANS", "ESMER", "ESNAF", "ESNEK", "ESPRİ", "ESRAR",
        "EŞARP", "EŞLİK", "EŞSİZ", "ETKEN", "ETKİN", "ETRAF", "EVCİL", "EVLAT", "EVRAK",
        "EVREN", "EVRİM", "EYLEM", "EYLÜL", "EYVAH", "EZBER", "FACİA", "FAKAT", "FAKİR",
        "FALCI", "FAYDA", "FAZLA", "FELEK", "FENER", "FERAH", "FESAT", "FETİH", "FIKRA",
        "FIRÇA", "FIRIN", "FITIK", "FİDAN", "FİGÜR", "FİKİR", "FİLET", "FİLİZ", "FİNAL",
        "FİRAR", "FİRMA", "FİŞEK", "FİTİL", "FİYAT", "FİZİK", "FLÖRT", "FOLYO", "FORMA",
        "FORUM", "FOSİL", "FUNDA", "GAFİL", "GALİP", "GAMZE", "GARAJ", "GARİP", "GAYET",
        "GAZAP", "GAZOZ", "GEÇEN", "GEÇER", "GEÇİM", "GEÇİŞ", "GEÇİT", "GELEN", "GELİN",
        "GELİR", "GELİŞ", "GENEL", "GENİŞ", "GENİZ", "GERÇİ", "GEREK", "GERGİ", "GEYİK",
        "GICIK", "GİDER", "GİDİŞ", "GİRİŞ", "GİTAR", "GİYİM", "GİZEM", "GİZLİ", "GONCA",
        "GORİL", "GÖBEK", "GÖĞÜS", "GÖLET", "GÖLGE", "GÖNÜL", "GÖREV", "GÖRGÜ", "GÖRÜŞ",
        "GÖVDE", "GÖZCÜ", "GÖZDE", "GÖZLÜ", "GURUR", "GÜBRE", "GÜÇLÜ", "GÜDÜM", "GÜĞÜM",
        "GÜLLE", "GÜLLÜ", "GÜLÜŞ", "GÜMÜŞ", "GÜNAH", "GÜNDE", "GÜNEŞ", "GÜNEY", "GÜNLÜ",
        "GÜREŞ", "GÜVEÇ", "GÜVEN", "GÜZEL", "HABER", "HACİM", "HACİZ", "HAFIZ", "HAFİF",
        "HAFTA", "HAKEM", "HAKİM", "HAKLI", "HALAT", "HALAY", "HALEN", "HALİÇ", "HALKA",
        "HAMAK", "HAMAL", "HAMAM", "HAMLE", "HAMSİ", "HAMUR", "HANCI", "HANGİ", "HANIM",
        "HAPİS", "HARAM", "HAREM", "HARİÇ", "HASAR", "HASAT", "HASIR", "HASTA", "HATIR",
        "HATİP", "HATTA", "HAVLU", "HAVUÇ", "HAVUZ", "HAYAL", "HAYAT", "HAYDİ", "HAYIR",
        "HAZAN", "HAZIR", "HEDEF", "HEKİM", "HELAL", "HELVA", "HEMEN", "HENÜZ", "HEPSİ",
        "HERİF", "HESAP", "HEVES", "HEYBE", "HEYET", "HIRKA", "HISIM", "HIYAR", "HIZIR",
        "HIZLI", "HİCAP", "HİLAL", "HİSAR", "HİSSE", "HİTAP", "HOROZ", "HOŞAF", "HUDUT",
        "HUKUK", "HURDA", "HURMA", "HUZUR", "HÜCRE", "HÜCUM", "HÜKÜM", "HÜLYA", "HÜNER",
        "HÜZÜN", "ILICA", "IRMAK", "ISLAK", "ISLIK", "ISSIZ", "İBARE", "İBLİS", "İBRET",
        "İÇERİ", "İÇKİN", "İDARE", "İDDİA", "İDEAL", "İDMAN", "İFADE", "İFFET", "İFLAS",
        "İFTAR", "İHALE", "İHBAR", "İHLAL", "İHMAL", "İHRAM", "İHSAN", "İKLİM", "İKRAM",
        "İKRAR", "İKSİR", "İLAHİ", "İLAVE", "İLERİ", "İLETİ", "İLHAM", "İLKEL", "İLLET",
        "İLMİK", "İMDAT", "İMECE", "İMKAN", "İNCİR", "İNKAR", "İNSAF", "İNSAN", "İPLİK",
        "İPTAL", "İPUCU", "İRADE", "İRFAN", "İRMİK", "İRONİ", "İSHAL", "İSKAN", "İSLAM",
        "İSPAT", "İSRAF", "İSTEK", "İSTEM", "İSTİF", "İSYAN", "İŞGAL", "İŞLEM", "İŞLEV",
        "İŞTAH", "İTAAT", "İTHAL", "İTİNA", "İYİCE", "İZMİR", "İZOLE", "JETON", "JİLET",
        "JOKER", "KABAK", "KABAN", "KABİL", "KABİN", "KABİR", "KABLO", "KABUK", "KABUL",
        "KABUS", "KAÇAK", "KAÇIŞ", "KADAR", "KADEH", "KADEM", "KADER", "KADIN", "KADİR",
        "KADRO", "KAFES", "KAĞIT", "KAHVE", "KAKAO", "KALAY", "KALÇA", "KALEM", "KALFA",
        "KALIN", "KALIP", "KALIŞ", "KANAL", "KANAT", "KANCA", "KANIT", "KANKA", "KANLI",
        "KANUN", "KAPAK", "KAPAN", "KAPLI", "KAPUT", "KARAR", "KARGA", "KARGO", "KARIN",
        "KARIŞ", "KARLI", "KARMA", "KARNE", "KARŞI", "KASAP", "KASET", "KASIK", "KASIM",
        "KASIT", "KASKO", "KAŞAR", "KAŞIK", "KAŞİF", "KATAR", "KATIK", "KATIR", "KATİP",
        "KATKI", "KATLI", "KAVAK", "KAVAL", "KAVGA", "KAVİM", "KAVUK", "KAVUN", "KAYAK",
        "KAYGI", "KAYIK", "KAYIN", "KAYIP", "KAYIŞ", "KAYIT", "KAZAK", "KAZAN", "KAZIK",
        "KAZMA", "KEBAP", "KEDER", "KEFAL", "KEFEN", "KEFİL", "KEFİR", "KEKİK", "KELEK",
        "KELLE", "KEMAL", "KEMAN", "KEMER", "KEMİK", "KENAR", "KENDİ", "KENET", "KEPÇE",
        "KEPEK", "KEREM", "KERİZ", "KESİK", "KESİM", "KESİN", "KESİR", "KESİT", "KEŞİF",
        "KEŞKE", "KETEN", "KEYİF", "KIZAK", "KIZIL", "KİBAR", "KİBİR", "KİLER", "KİLİM",
        "KİLİT", "KİMSE", "KİMYA", "KİRAZ", "KİREÇ", "KİRLİ", "KİRPİ", "KİTAP", "KİTLE",
        "KLİMA", "KOBRA", "KOÇAN", "KOĞUŞ", "KOKMA", "KOLAJ", "KOLAY", "KOLEJ", "KOLON",
        "KOLYE", "KOMBİ", "KOMİK", "KOMŞU", "KOMUT", "KONAK", "KONUK", "KONUM", "KONUŞ",
        "KONUT", "KONYA", "KOPUK", "KORKU", "KORNA", "KORSE", "KORUK", "KOŞUL", "KOVAN",
        "KOYUN", "KÖFTE", "KÖKEN", "KÖKLÜ", "KÖMÜR", "KÖPEK", "KÖPRÜ", "KÖPÜK", "KÖRPE",
        "KÖŞEK", "KÖYLÜ", "KREDİ", "KREMA", "KROKİ", "KUBBE", "KUCAK", "KUDUZ", "KUKLA",
        "KULAK", "KULİS", "KULÜP", "KUMAR", "KUMAŞ", "KUMRU", "KUPON", "KURAK", "KURAL",
        "KURAM", "KURGU", "KURNA", "KURUL", "KURUM", "KURUŞ", "KUSUR", "KUŞAK", "KUŞKU",
        "KUTLU", "KUTUP", "KUZEN", "KUZEY", "KÜÇÜK", "KÜFÜR", "KÜLAH", "KÜLOT", "KÜMES",
        "KÜNYE", "KÜREK", "KÜRSÜ", "KÜTLE", "KÜTÜK", "KÜVET", "LAKAP", "LAKİN", "LAMBA",
        "LANET", "LAVAŞ", "LAYIK", "LAZER", "LAZIM", "LEĞEN", "LEHÇE", "LEVHA", "LEZİZ",
        "LİDER", "LİMAN", "LİMİT", "LİMON", "LİSAN", "LİSTE", "LİTRE", "LOKAL", "LOKMA",
        "LOKUM", "LÜFER", "LÜGAT", "LÜTUF", "LÜZUM", "MACUN", "MADDE", "MADDİ", "MADEM",
        "MADEN", "MAFYA", "MAGMA", "MAHAL", "MAHİR", "MAKAM", "MAKAS", "MAKET", "MAKUL",
        "MALİK", "MAMUL", "MANAV", "MANDA", "MANGA", "MANGO", "MANTAR", "MANTI", "MANTO",
        "MARKA", "MARTI", "MARUL", "MASAL", "MASKE", "MASÖR", "MASUM", "MAYIN", "MAYIS",
        "MAZOT", "MEBUS", "MECAL", "MECAZ", "MECRA", "MEDYA", "MEĞER", "MEKAN", "MEKİK",
        "MELEK", "MELEZ", "MEMUR", "MERAK", "MERAM", "MERMİ", "MESAJ", "MESAİ", "MESUT",
        "MEŞİN", "METAL", "METİN", "METOT", "METRE", "METRO", "MEVKİ", "MEVZU", "MEYVE",
        "MEZAR", "MEZUN", "MISIR", "MİDYE", "MİKRO", "MİLAT", "MİLLİ", "MİMAR", "MİMİK",
        "MİNİK", "MİRAÇ", "MİRAS", "MİSAL", "MİZAÇ", "MİZAH", "MOBİL", "MODEL", "MODEM",
        "MODÜL", "MOLLA", "MOLOZ", "MORAL", "MOTEL", "MOTİF", "MOTOR", "MUCİT", "MUĞLA",
        "MUMYA", "MUSKA", "MUTLU", "MÜDÜR", "MÜFTÜ", "MÜHİM", "MÜHÜR", "MÜJDE", "MÜMİN",
        "MÜZİK", "NABIZ", "NADİR", "NAĞME", "NAKIŞ", "NAKİL", "NAKİT", "NAMAZ", "NAMLU",
        "NAMUS", "NARİN", "NASIL", "NASIR", "NAZAR", "NAZİK", "NAZLI", "NEDEN", "NEFES",
        "NEFİS", "NEHİR", "NEMLİ", "NESİL", "NESNE", "NEZİH", "NEZLE", "NİÇİN", "NİĞDE",
        "NİKAH", "NİKEL", "NİMET", "NİNNİ", "NİSAN", "NİŞAN", "NİYET", "NİZAM", "NOHUT",
        "NOKTA", "NOTER", "NÖBET", "NÖRON", "NUTUK", "NÜANS", "NÜFUS", "NÜSHA", "OĞLAK",
        "OĞLAN", "OKSİT", "OKUMA", "OLASI", "OLGUN", "OMLET", "ONLAR", "ONLUK", "OPERA",
        "OPTİK", "ORADA", "ORASI", "ORGAN", "ORMAN", "ORTAK", "ORTAM", "OTLAK", "OYMAK",
        "OYNAK", "ÖDEME", "ÖDLEK", "ÖDÜNÇ", "ÖĞLEN", "ÖKSÜZ", "ÖLÇEK", "ÖLÇÜM", "ÖLMEK",
        "ÖNDER", "ÖNERİ", "ÖNLEM", "ÖNLÜK", "ÖRDEK", "ÖRGÜT", "ÖRMEK", "ÖRNEK", "ÖRTÜK",
        "ÖTEKİ", "PABUÇ", "PAKET", "PALET", "PALTO", "PAMUK", "PANDA", "PANEL", "PANİK",
        "PAPAZ", "PARÇA", "PARKE", "PARTİ", "PASİF", "PASLI", "PASTA", "PATEN", "PATİK",
        "PAYDA", "PAZAR", "PEDAL", "PELİN", "PEMBE", "PENÇE", "PENSE", "PERDE", "PERON",
        "PERUK", "PEŞİN", "PETEK", "PINAR", "PİLAV", "PİLİÇ", "PİLOT", "PİPET", "PİŞİK",
        "PİŞME", "PİTON", "PİYES", "PİZZA", "PLAKA", "PLAZA", "POKER", "POLAR", "POLEN",
        "POLİS", "POMPA", "POSTA", "POŞET", "POTİN", "PRENS", "PROJE", "PROVA", "PUDRA",
        "PULLU", "PUSAT", "PUSLU", "PÜRÜZ", "RADAR", "RADYO", "RAHAT", "RAHİM", "RAHİP",
        "RAKAM", "RAKET", "RAKIM", "RAKİP", "RAMPA", "RANZA", "RAPOR", "REÇEL", "REFAH",
        "REFİK", "REHİN", "REJİM", "REKOR", "RENDE", "RESİM", "RESMİ", "REYON", "REZİL",
        "RİMEL", "RİTİM", "ROBOT", "ROKET", "ROMAN", "ROSTO", "ROZET", "RÖGAR", "RÖTAR",
        "RUBLE", "RUGAN", "RUHLU", "RULET", "RUMUZ", "RUTİN", "RÜTBE", "SABAH", "SABAN",
        "SABIR", "SABİT", "SABUN", "SAÇAK", "SAÇLI", "SAÇMA", "SADIK", "SAFİR", "SAFRA",
        "SAĞIR", "SAHAN", "SAHİL", "SAHİP", "SAHNE", "SAHTE", "SAHUR", "SAKAL", "SAKAR",
        "SAKAT", "SAKİN", "SAKIZ", "SAKLI", "SAKSI", "SALAK", "SALAM", "SALÇA", "SALEP",
        "SALGI", "SALİM", "SALON", "SALSA", "SALYA", "SAMAN", "SANAL", "SANAT", "SANCI",
        "SANIK", "SANKİ", "SAPAN", "SAPLI", "SAPMA", "SARAY", "SARGI", "SARIK", "SARIM",
        "SARMA", "SATEN", "SATIR", "SATIŞ", "SAUNA", "SAVAŞ", "SAVCI", "SAYAÇ", "SAYFA",
        "SAYGI", "SAYIM", "SAYIN", "SAZAN", "SEANS", "SEBEP", "SEBZE", "SEÇİM", "SEÇKİ",
        "SEÇME", "SEDEF", "SEDİR", "SEDYE", "SEFER", "SEFİL", "SEHER", "SEHPA", "SEKİZ",
        "SEKME", "SELAM", "SEMER", "SEPET", "SERAP", "SERÇE", "SERGİ", "SERİN", "SERUM",
        "SESLİ", "SEVAP", "SEVDA", "SEVER", "SEVGİ", "SEVİM", "SEYİR", "SEZGİ", "SEZON",
        "SICAK", "SIÇAN", "SIFAT", "SIFIR", "SIĞIR", "SIKÇA", "SIKMA", "SINAV", "SINIF",
        "SINIR", "SIRÇA", "SIRIK", "SIRLI", "SIRMA", "SITMA", "SIZMA", "SİCİL", "SİĞİL",
        "SİHİR", "SİİRT", "SİKKE", "SİLAH", "SİLGİ", "SİLİK", "SİLLE", "SİMGE", "SİMİT",
        "SİMYA", "SİNEK", "SİNİR", "SİNOP", "SİNSİ", "SİPER", "SİREN", "SİRKE", "SİSLİ",
        "SİTEM", "SİVİL", "SİVRİ", "SİYAH", "SOFRA", "SOĞAN", "SOĞUK", "SOKAK", "SOKET",
        "SOLCU", "SOLUK", "SOMON", "SOMUN", "SOMUT", "SONAR", "SONDA", "SONRA", "SONUÇ",
        "SORGU", "SORUN", "SOSİS", "SOYLU", "SOYUT", "SÖĞÜŞ", "SÖĞÜT", "SÖNÜK", "SÖZCÜ",
        "SÖZDE", "SÖZEL", "SÖZLÜ", "SPREY", "STANT", "STATÜ", "STRES", "SUBAY", "SUCUK",
        "SUÇLU", "SUDAN", "SULAK", "SUNAK", "SUNUM", "SURAT", "SURET", "SUSAM", "SUSUZ",
        "SÜLÜK", "SÜLÜN", "SÜMÜK", "SÜNGÜ", "SÜPER", "SÜRAT", "SÜREÇ", "SÜRGÜ", "SÜRME",
        "SÜRÜM", "SÜSLÜ", "SÜTÇÜ", "SÜTLÜ", "SÜTUN", "SÜZME", "ŞAFAK", "ŞAHIS", "ŞAHİN",
        "ŞAHİT", "ŞAMAR", "ŞANLI", "ŞAPKA", "ŞARAP", "ŞARKI", "ŞAŞMA", "ŞAYET", "ŞEBEK",
        "ŞEHİR", "ŞEHİT", "ŞEKER", "ŞEKİL", "ŞEMSİ", "ŞEREF", "ŞERİT", "ŞİFRE", "ŞİMAL",
        "ŞİMDİ", "ŞİRİN", "ŞİŞKO", "ŞİŞME", "ŞOFÖR", "ŞÖLEN", "ŞÖYLE", "ŞUBAT", "ŞURUP",
        "ŞÜKÜR", "ŞÜPHE", "TABAK", "TABAN", "TABİİ", "TABİP", "TABİR", "TABLA", "TABLO",
        "TABUR", "TABUT", "TACİR", "TAHİN", "TAHTA", "TAKAS", "TAKIM", "TAKİP", "TAKKE",
        "TAKLA", "TAKMA", "TAKOZ", "TAKSİ", "TALEP", "TALİH", "TALİM", "TAMAM", "TAMİR",
        "TANGO", "TANIK", "TANIM", "TANIŞ", "TANRI", "TAPMA", "TARAF", "TARAK", "TARIM",
        "TARİF", "TARİH", "TARLA", "TARTI", "TASMA", "TAŞIT", "TAŞLI", "TAŞMA", "TAŞRA",
        "TATAR", "TATİL", "TATLI", "TAVAN", "TAVIR", "TAVİZ", "TAVLA", "TAVUK", "TAYFA",
        "TAYİN", "TAZİM", "TEKEL", "TEKER", "TEKİL", "TEKİN", "TEKİR", "TEKKE", "TEKME",
        "TEKNE", "TELAŞ", "TELEF", "TELİF", "TELLİ", "TEMAS", "TEMEL", "TEMİN", "TEMİZ",
        "TEMPO", "TENHA", "TENİS", "TENOR", "TENTE", "TEORİ", "TEPKİ", "TERAS", "TERİM",
        "TERLİ", "TERÖR", "TERZİ", "TESİR", "TESİS", "TESTİ", "TETİK", "TEYİT", "TEYZE",
        "TEZAT", "TEZEK", "TIBBİ", "TIKAÇ", "TIKIR", "TIMAR", "TIRAŞ", "TİLKİ", "TİNER",
        "TİPİK", "TİRAJ", "TİTAN", "TİTİZ", "TOHUM", "TOKAT", "TOLGA", "TONİK", "TOPAÇ",
        "TOPAL", "TOPAZ", "TOPÇU", "TOPLU", "TOPUK", "TOPUZ", "TORBA", "TORNA", "TORUN",
        "TOSUN", "TOZLU", "TÖREN", "TÖRPÜ", "TÖVBE", "TRAFO", "TUFAN", "TUGAY", "TUĞLA",
        "TUĞRA", "TUHAF", "TULUM", "TUNİK", "TURNA", "TURŞU", "TURTA", "TUTAK", "TUTAM",
        "TUTAR", "TUTKU", "TUTMA", "TUTUK", "TUTUM", "TUVAL", "TUZAK", "TUZLA", "TUZLU",
        "TÜFEK", "TÜMEL", "TÜMEN", "TÜMÖR", "TÜNEL", "TÜRBE", "TÜREV", "TÜRKÜ", "TÜRLÜ",
        "TÜTSÜ", "TÜTÜN", "TÜYLÜ", "TÜZÜK", "UCUBE", "UÇMAK", "UĞRAŞ", "UKALA", "ULUMA",
        "UMMAN", "UNSUR", "UNVAN", "URGAN", "USANÇ", "UTANÇ", "UYARI", "UYGAR", "UYGUN",
        "UYSAL", "UZMAN", "ÜCRET", "ÜÇGEN", "ÜLKER", "ÜLSER", "ÜMMET", "ÜNİTE", "ÜNLEM",
        "ÜRGÜP", "ÜSLUP", "ÜSTAT", "ÜSTÜN", "ÜZERE", "ÜZGÜN", "ÜZÜCÜ", "VAGON", "VAHİM",
        "VAHİY", "VAHŞİ", "VAKIF", "VAKİT", "VAKUM", "VALİZ", "VAPUR", "VARIŞ", "VARİL",
        "VARİS", "VASAT", "VASIF", "VAŞAK", "VATAN", "VEBAL", "VEFAT", "VEKİL", "VELET",
        "VEREM", "VERGİ", "VERİM", "VEZİR", "VEZNE", "VİDEO", "VİLLA", "VİRAJ", "VİRAN",
        "VİRÜS", "VİSKİ", "VİŞNE", "VİTES", "VOKAL", "VOLTA", "VOTKA", "VURGU", "VURMA",
        "VURUŞ", "VÜCUT", "YABAN", "YAĞCI", "YAĞIŞ", "YAĞIZ", "YAĞLI", "YAĞMA", "YAHNİ",
        "YAHUT", "YAKIN", "YAKIT", "YAKMA", "YAKUT", "YALAN", "YALIN", "YAMAÇ", "YAMAK",
        "YAMAN", "YAMUK", "YANAK", "YANIK", "YANIT", "YANKI", "YANLI", "YANMA", "YAPAY",
        "YAPIM", "YAPIŞ", "YAPIT", "YAPMA", "YARAR", "YAREN", "YARGI", "YARIK", "YARIM",
        "YARIN", "YARIŞ", "YARMA", "YASAK", "YASAL", "YASLI", "YASSI", "YAŞAM", "YAŞIT",
        "YAŞLI", "YATAK", "YATAY", "YATIK", "YATIM", "YATIŞ", "YATMA", "YAVAN", "YAVAŞ",
        "YAVER", "YAVRU", "YAVUZ", "YAYGI", "YAYIK", "YAYIM", "YAYIN", "YAYLA", "YAYLI",
        "YAZAR", "YAZGI", "YAZIK", "YAZIM", "YAZIN", "YAZIT", "YAZMA", "YEDEK", "YEĞEN",
        "YELEK", "YEMEK", "YEMİN", "YEMİŞ", "YENGE", "YENİK", "YENME", "YEREL", "YERLİ",
        "YEŞİL", "YETİM", "YETKİ", "YIĞIN", "YIKIK", "YIKIM", "YIKMA", "YILAN", "YILGI",
        "YILKI", "YİĞİT", "YİRMİ", "YOBAZ", "YOĞUN", "YOKSA", "YOKUŞ", "YOLCU", "YOLLU",
        "YONCA", "YONGA", "YORGA", "YORMA", "YORUM", "YOSUN", "YUDUM", "YUFKA", "YULAF",
        "YUMAK", "YUMRU", "YUMUK", "YUNAN", "YUNUS", "YUTAK", "YUTMA", "YUVAR", "YÜKLÜ",
        "YÜREK", "YÜZDE", "YÜZER", "YÜZEY", "YÜZLÜ", "YÜZME", "YÜZÜK", "ZAFER", "ZALİM",
        "ZAMAN", "ZAMİR", "ZAMLI", "ZARAR", "ZARİF", "ZATEN", "ZAYIF", "ZEBRA", "ZEHİR",
        "ZEKAT", "ZEMİN", "ZENCİ", "ZERRE", "ZEVCE", "ZIMBA", "ZİHİN", "ZİKİR", "ZİLLİ",
        "ZİNDE", "ZİRVE", "ZİYAN", "ZOMBİ", "ZORBA", "ZORLA", "ZORLU", "ZULÜM", "ZURNA",
        "ZÜMRE", "ZÜPPE", "BATON", "VİRAL", "DRONE", "LİNK", "BLOG", "KAMP", "KREM",
        "LİSTE", "MODEL", "PANEL", "ROBOT", "SİBER", "TWEET", "VLOG", "YAYIN"
    ],
    6: [
        "ABAJUR", "ABARTI", "ABLUKA", "ACAYİP", "ACENTE", "AÇIKÇA", "AÇILIM", "AÇILIŞ",
        "AÇILMA", "ADALET", "ADAMAK", "ADAPTE", "ADLİYE", "AFACAN", "AFRİKA", "AĞLAMA",
        "AHİRET", "AJANDA", "AKARSU", "AKASYA", "AKBABA", "AKILCI", "AKILLI", "AKINTI",
        "AKRABA", "AKSİNE", "AKTÜEL", "ALACAK", "ALAMET", "ALAŞIM", "ALAYCI", "ALBİNO",
        "ALERJİ", "ALIMLI", "ALINMA", "ALIŞIK", "ALIŞMA", "ALTMIŞ", "AMATÖR", "AMAZON",
        "AMİRAL", "ANALİZ", "ANALOG", "ANANAS", "ANARŞİ", "ANASON", "ANİDEN", "ANKARA",
        "ANLAMA", "ANLATI", "ANONİM", "ANTİKA", "APARTI", "ARALIK", "ARAYIŞ", "ARBEDE",
        "ARINMA", "ARITMA", "ARKADA", "ARMONİ", "ARTİST", "ARTVİN", "ASALAK", "ASALET",
        "ASAYİŞ", "ASFALT", "ASKERİ", "ASKIDA", "AŞİRET", "ATALET", "ATASÖZ", "ATELYE",
        "ATEŞLİ", "ATILIM", "ATMACA", "ATOMİK", "AVRUPA", "AVUKAT", "AVUNTU", "AYAKLI",
        "AYAKTA", "AYARLI", "AYBAŞI", "AYIRMA", "AYKIRI", "AYNALI", "AYNISI", "AYRICA",
        "AZALMA", "AZAMET", "AZİMLİ", "BABACA", "BADANA", "BAĞNAZ", "BAHANE", "BAKICI",
        "BAKİRE", "BALAYI", "BALÇIK", "BALDIR", "BALDIZ", "BALGAM", "BALİNA", "BALKON",
        "BALSAM", "BANDAJ", "BANKER", "BARAKA", "BARBAR", "BARBUN", "BARDAK", "BARMEN",
        "BASINÇ", "BASKIN", "BASKÜL", "BASTON", "BAŞARI", "BAŞBUĞ", "BAŞKAN", "BAŞLIK",
        "BAŞROL", "BAŞTAN", "BATILI", "BATTAL", "BAYGIN", "BAYKUŞ", "BAYRAK", "BAYTAR",
        "BEDAVA", "BEĞENİ", "BELALI", "BELLEK", "BENZER", "BENZİN", "BERBAT", "BERDUŞ",
        "BESİCİ", "BEŞERİ", "BEŞGEN", "BEYGİR", "BEYLİK", "BEZEME", "BEZGİN", "BİÇARE",
        "BİENAL", "BİFTEK", "BİKİNİ", "BİLGİÇ", "BİLGİN", "BİLİNÇ", "BİLLUR", "BİNİCİ",
        "BİRÇOK", "BİRDEN", "BİRLİK", "BİSTRO", "BİTKİN", "BİTLİS", "BLOKAJ", "BODRUM",
        "BOĞMAK", "BOĞUCU", "BOLERO", "BOLLUK", "BOMBOŞ", "BONBON", "BONCUK", "BONKÖR",
        "BORÇLU", "BORDRO", "BOŞLUK", "BOYACI", "BOYALI", "BOYAMA", "BOYLAM", "BOYNUZ",
        "BOZAYI", "BOZGUN", "BOZKIR", "BOZMAK", "BRANDA", "BRİKET", "BROKER", "BROŞÜR",
        "BUDALA", "BUDİST", "BUĞULU", "BUHRAN", "BULGAR", "BULGUR", "BULVAR", "BURADA",
        "BURASI", "BURAYA", "BURÇAK", "BURSLU", "BUZLUK", "BÜLBÜL", "BÜLTEN", "BÜYÜCÜ",
        "BÜYÜLÜ", "CAMBAZ", "CAMLIK", "CAMSIZ", "CANDAN", "CARİYE", "CAZİBE", "CEMAAT",
        "CENNET", "CERRAH", "CETVEL", "CEYLAN", "CEZALI", "CİDDEN", "CİLALI", "CİVCİV",
        "COŞKUN", "COŞMAK", "CUMHUR", "CÜMBÜŞ", "ÇAKMAK", "ÇAMLIK", "ÇAPKIN", "ÇAPRAZ",
        "ÇARDAK", "ÇARPIK", "ÇARPIM", "ÇARPMA", "ÇARŞAF", "ÇATLAK", "ÇAVDAR", "ÇAYLAK",
        "ÇEKİCİ", "ÇEKYAT", "ÇELENK", "ÇENGEL", "ÇENTİK", "ÇERKEZ", "ÇETELE", "ÇEVİRİ",
        "ÇEVRİM", "ÇIĞLIK", "ÇIKMAZ", "ÇILGIN", "ÇİFTÇİ", "ÇİĞDEM", "ÇİRKİN", "ÇOKGEN",
        "ÇOKLUK", "ÇÖPLÜK", "ÇÜRÜME", "DAKİKA", "DALGIN", "DANSÇI", "DANSÖZ", "DARGIN",
        "DAVACI", "DAVALI", "DAZLAK", "DEFİLE", "DEFİNE", "DEHŞET", "DEKONT", "DELİCE",
        "DEMODE", "DENEME", "DEPREM", "DERGAH", "DERHAL", "DERMAN", "DERNEK", "DERTLİ",
        "DERVİŞ", "DESTAN", "DESTEK", "DESTUR", "DEŞARJ", "DEVASA", "DEVRAN", "DEVRİK",
        "DEVRİM", "DIŞARI", "DİKİLİ", "DİKKAT", "DİLBER", "DİLSİZ", "DİNAMO", "DİNDAR",
        "DİNGİN", "DİPNOT", "DİREKT", "DİRENÇ", "DİRSEK", "DİSKET", "DİŞLİK", "DİVANE",
        "DİZAYN", "DİZGİN", "DOÇENT", "DOKSAN", "DOKTOR", "DOKUMA", "DOLAMA", "DOLGUN",
        "DOLMUŞ", "DOMİNO", "DOSTÇA", "DOYMAK", "DOYGUN", "DÖŞEME", "DURGUN", "DURMAK",
        "DUYURU", "DÜELLO", "DÜKKAN", "DÜMDÜZ", "DÜRÜST", "DÜŞKÜN", "DÜŞMAN", "DÜZENE",
        "DÜZİNE", "DÜZLÜK", "EBABİL", "ECZACI", "ECZANE", "EDİRNE", "EFSANE", "EGEMEN",
        "EGOİST", "EĞİLİM", "EĞİTİM", "EKLEME", "EKSPER", "EKSTRA", "ELAZIĞ", "ELBİSE",
        "ELEMAN", "ELMALI", "ELVEDA", "EMANET", "EMEKLİ", "EMPATİ", "ENDEKS", "ENDİŞE",
        "ENERJİ", "ENGEBE", "ENİŞTE", "ERİMEK", "ERİŞTE", "ERTESİ", "ESARET", "ESASEN",
        "ESASLI", "ESİNTİ", "ESKİCİ", "ESNEME", "EŞKİYA", "ETEKLİ", "ETKİLİ", "EZİYET",
        "FAKTÖR", "FANİLA", "FARKLI", "FATİHA", "FATURA", "FAYANS", "FELAKET", "FERMAN",
        "FIRSAT", "FİLTRE", "FİNANS", "FİNCAN", "FİRARİ", "FİRUZE", "FİSTAN", "FİYAKA",
        "FLANEL", "FORMAT", "FORMÜL", "FORVET", "FOSFOR", "FRİKİK", "FUKARA", "FUTBOL",
        "GAFLET", "GALERİ", "GALİBA", "GARSON", "GAYRET", "GAZETE", "GAZİNO", "GEÇMİŞ",
        "GEMİCİ", "GERÇEK", "GERDAN", "GERGİN", "GERİCİ", "GEVŞEK", "GEZGİN", "GEZİCİ",
        "GİRDAP", "GLİKOZ", "GLOBAL", "GOFRET", "GÖÇEBE", "GÖÇMEN", "GÖMÜLÜ", "GÖNDER",
        "GÖRSEL", "GÖRÜCÜ", "GÖZLÜK", "GRAFİK", "GRAMER", "GRANİT", "GRAVÜR", "GURBET",
        "GÜÇLÜK", "GÜÇSÜZ", "GÜLÜNÇ", "GÜMRÜK", "GÜNCEL", "GÜNDEM", "GÜNDÜZ", "GÜNLÜK",
        "HADİSE", "HAFIZA", "HAFİYE", "HAKİKİ", "HAKSIZ", "HALİFE", "HALTER", "HAMİLE",
        "HANÇER", "HANTAL", "HARABE", "HARİCİ", "HARİKA", "HARİTA", "HARMAN", "HASRET",
        "HASSAS", "HAŞARI", "HAŞERE", "HAŞHAŞ", "HATALI", "HATIRA", "HATTAT", "HAVALE",
        "HAYDUT", "HAYLAZ", "HAYRAN", "HAYRET", "HAYVAN", "HAZİNE", "HEDİYE", "HENDEK",
        "HERKES", "HEYKEL", "HIRÇIN", "HIRSIZ", "HIRSLI", "HIRVAT", "HİBRİT", "HİCRET",
        "HİÇBİR", "HİJYEN", "HİKAYE", "HİKMET", "HİLELİ", "HİMAYE", "HİNTÇE", "HİPNOZ",
        "HİZMET", "HORMON", "HORTUM", "HOŞNUT", "HOYRAT", "HUKUKİ", "HURAFE", "HUYSUZ",
        "HÜRMET", "HÜSRAN", "ILIMLI", "ISINMA", "IZGARA", "İBADET", "İBARET", "İBİBİK",
        "İCAZET", "İÇECEK", "İÇERİK", "İÇGÜDÜ", "İÇİNDE", "İDARECİ", "İDARİ", "İĞRENÇ",
        "İHANET", "İHTİVA", "İHTİYAR", "İKİLEM", "İKİNCİ", "İLAÇLI", "İLETİM", "İLGİLİ",
        "İLGİNÇ", "İLİŞKİ", "İLLAKİ", "İMALAT", "İMANLI", "İMZALI", "İNANIŞ", "İNANMA",
        "İNATÇI", "İNAYET", "İNCELİ", "İNEKLİ", "İNSANİ", "İNŞAAT", "İNTİBA", "İPOTEK",
        "İRONİK", "İSİMLİ", "İSKELE", "İSLAMİ", "İSTEME", "İSTİFA", "İSTİLA", "İŞARET",
        "İŞİTME", "İŞLEME", "İTİBAR", "İTİFAK", "İTİMAT", "İTİRAF", "İTİRAZ", "İYİLİK",
        "İZAHAT", "İZİNLİ", "JÜBİLE", "KABİNE", "KABİLE", "KADİFE", "KAFİLE", "KAFİYE",
        "KALICI", "KALİTE", "KALKAN", "KALLEŞ", "KALORİ", "KALPAK", "KAMARA", "KAMERA",
        "KANAAT", "KANAMA", "KANDİL", "KANGAL", "KANSER", "KANSIZ", "KANTAR", "KANTİN",
        "KANUNİ", "KAOTİK", "KAPALI", "KAPAMA", "KAPARO", "KAPICI", "KAPLAN", "KAPSAM",
        "KAPSÜL", "KAPTAN", "KARACA", "KARATE", "KARBON", "KARDEŞ", "KARELİ", "KARPUZ",
        "KARŞIT", "KARTAL", "KARTON", "KARTUŞ", "KASABA", "KASKET", "KASNAK", "KASVET",
        "KAŞKOL", "KATMAN", "KATMER", "KATRAN", "KAUÇUK", "KAVRAM", "KAVRUK", "KAYGAN",
        "KAYISI", "KAYMAK", "KAYNAK", "KAYNAR", "KAZANÇ", "KEKEME", "KEKLİK", "KELİME",
        "KEPENK", "KERATA", "KERPİÇ", "KERTİK", "KESİCİ", "KESKİN", "KEŞKEK", "KEZZAP",
        "KIBRIS", "KILCAL", "KILÇIK", "KINALI", "KINAMA", "KIRACI", "KIRBAÇ", "KIRGIN",
        "KIRICI", "KIRSAL", "KISACA", "KISMET", "KISRAK", "KIŞLIK", "KITLIK", "KIVANÇ",
        "KIVRAK", "KIVRIM", "KIYICI", "KIYMET", "KIZGIN", "KİBRİT", "KİMYON", "KİNAYE",
        "KİNDAR", "KLASİK", "KLASÖR", "KLAVYE", "KLİNİK", "KOBALT", "KOLERA", "KOLTUK",
        "KOMEDİ", "KOMİTE", "KOMPLE", "KOMPLO", "KONFOR", "KONGRE", "KONSER", "KONSOL",
        "KONTAK", "KONTES", "KONTÖR", "KONVOY", "KORKAK", "KORKMA", "KORNİŞ", "KORONA",
        "KORUCU", "KORUMA", "KORVET", "KOSTÜM", "KOVBOY", "KOZMİK", "KÖSTEK", "KÖŞELİ",
        "KRAVAT", "KRİPTO", "KRİTER", "KRİTİK", "KRONİK", "KUDRET", "KULLUK", "KULÜBE",
        "KUMRAL", "KUMSAL", "KUNDAK", "KURBAN", "KURNAZ", "KURUCU", "KURULU", "KURUMA",
        "KUSMAK", "KUŞLUK", "KUTSAL", "KUVVET", "KUYRUK", "KÜKÜRT", "KÜLLÜK", "KÜLTÜR",
        "KÜNEFE", "KÜPELİ", "KÜRTAJ", "KÜSKÜN", "KÜSTAH", "LAHANA", "LASTİK", "LATİFE",
        "LAVABO", "LEKELİ", "LEOPAR", "LEYLAK", "LEYLEK", "LEZZET", "LÜKSÜZ", "MACERA",
        "MAĞARA", "MAĞAZA", "MAĞDUR", "MAĞLUP", "MAĞRUR", "MAHKUM", "MAHLUK", "MAHMUR",
        "MAHSUL", "MAHSUR", "MAHSUS", "MAKALE", "MAKARA", "MAKBUZ", "MAKİNE", "MAKYAJ",
        "MALİYE", "MANEVİ", "MANKEN", "MANTIK", "MARKET", "MASRAF", "MATBAA", "MATKAP",
        "MAYMUN", "MAZHAR", "MAZLUM", "MECBUR", "MECLİS", "MECNUN", "MECZUP", "MEDENİ",
        "MEHTAP", "MEKTUP", "MELODİ", "MELTEM", "MEMNUN", "MENDİL", "MENZİL", "MERCEK",
        "MERCAN", "MERKEZ", "MERMER", "MERSİN", "MESAFE", "MESELE", "MESLEK", "MEŞALE",
        "MEŞGUL", "MEŞHUR", "METEOR", "MEVCUT", "MEVLİT", "MEVSİM", "MEYDAN", "MEZHEP",
        "MİLYAR", "MİLYON", "MİMARİ", "MİNARE", "MİNDER", "MİSKET", "MİSYON", "MİTİNG",
        "MİZAHİ", "MODERN", "MORLUK", "MOTİVE", "MOZAİK", "MUCİZE", "MUHTAR", "MUSLUK",
        "MUTFAK", "MÜMKÜN", "MÜSAİT", "MÜSLİM", "NAFAKA", "NAKAVT", "NAMZET", "NANKÖR",
        "NEFRET", "NEKTAR", "NEREDE", "NERESİ", "NEREYE", "NEŞELİ", "NETİCE", "NORMAL",
        "NUMARA", "NUMUNE", "ODACIK", "ODUNCU", "OLAĞAN", "OLANAK", "OLUMLU", "OLUŞUM",
        "OMURGA", "ONARIM", "ONAYLI", "ONURLU", "ORDULU", "ORTACA", "OTOBÜS", "OTOGAR",
        "OTOMAT", "OYLAMA", "OYNAMA", "OYUNCU", "ÖDEMEK", "ÖDENEK", "ÖDEVLİ", "ÖDÜLLÜ",
        "ÖFKELİ", "ÖLÇMEK", "ÖLÇÜLÜ", "ÖLÜMLÜ", "ÖNEMLİ", "ÖNERGE", "ÖNERME", "ÖNLEME",
        "ÖRTÜLÜ", "ÖZENLİ", "ÖZETLE", "PAHALI", "PANCAR", "PANJUR", "PARFÜM", "PARLAK",
        "PARMAK", "PAROLA", "PARSEL", "PASPAS", "PATİKA", "PATLAK", "PATRON", "PEÇETE",
        "PEKMEZ", "PERÇEM", "PERGEL", "PETROL", "PEYNİR", "PIRASA", "PİJAMA", "PİKNİK",
        "PİSLİK", "PİŞKİN", "PİŞMAN", "PİYANO", "PİYASA", "PLANLI", "POĞAÇA", "POLİÇE",
        "PORTRE", "PRATİK", "PUSULA", "PÜSKÜL", "RAĞBET", "RAĞMEN", "REÇETE", "REHBER",
        "REKLAM", "RENKLİ", "RESSAM", "REZERV", "RİSKLİ", "RUHSAT", "RÜZGAR", "SAADET",
        "SAATÇİ", "SADAKA", "SADECE", "SAĞLAM", "SAĞLIK", "SAHİBİ", "SAHİCİ", "SALATA",
        "SALGIN", "SALİSE", "SALKIM", "SAMİMİ", "SANAYİ", "SANDAL", "SANDIK", "SANİYE",
        "SANSÜR", "SARHOŞ", "SATICI", "SAYDAM", "SAYGIN", "SAYILI", "SEÇİCİ", "SEÇKİN",
        "SEKTÖR", "SEMBOL", "SERVET", "SERVİS", "SESSİZ", "SEVİNÇ", "SEVİYE", "SEZGİN",
        "SIKICI", "SİGARA", "SİNEMA", "SİNYAL", "SİSTEM", "SİYASİ", "SOHBET", "SOLGUN",
        "SONSUZ", "SOSYAL", "SÖYLEM", "SPİKER", "SPORCU", "STATİK", "STÜDYO", "SULTAN",
        "SUNUCU", "SUSKUN", "SUSMAK", "SÜLALE", "SÜMBÜL", "SÜNGER", "SÜNNET", "SÜRÜCÜ",
        "SÜTLAÇ", "SÜVARİ", "SÜZGEÇ", "ŞAHSEN", "ŞAKACI", "ŞALGAM", "ŞALVAR", "ŞANSLI",
        "ŞEBNEM", "ŞEFAAT", "ŞEFFAF", "ŞELALE", "ŞENLİK", "ŞEVKAT", "ŞEYTAN", "ŞIKLIK",
        "ŞİFALI", "ŞİMŞEK", "ŞİRKET", "ŞİŞMAN", "ŞÖMİNE", "ŞÜKRAN", "TABAKA", "TABELA",
        "TABİAT", "TABLET", "TABURE", "TAHMİN", "TAHRİP", "TAHSİL", "TAKLİT", "TAKSİM",
        "TAKSİT", "TAKTİK", "TAKVİM", "TALEBE", "TANIMA", "TANZİM", "TARAMA", "TARÇIN",
        "TARİFE", "TARİHİ", "TASLAK", "TAŞIMA", "TAŞKIN", "TATBİK", "TATMİN", "TAVŞAN",
        "TAYFUN", "TEBRİK", "TEDAVİ", "TEDBİR", "TEKLİF", "TEKNİK", "TEKRAR", "TEMBEL",
        "TEMBİH", "TEMSİL", "TENEKE", "TERAZİ", "TERLİK", "TERMOS", "TERTİP", "TESLİM",
        "TEŞHİS", "TEŞVİK", "TEZGAH", "TIRNAK", "TİCARİ", "TİMSAH", "TOPLAM", "TOPLUM",
        "TOPRAK", "TORPİL", "TRAFİK", "TRİBÜN", "TURİST", "TURİZM", "TUTKUN", "TUTSAK",
        "TUTUCU", "TÜCCAR", "TÜRBAN", "TÜRKÇE", "UÇURMA", "UÇURUM", "ULAŞIM", "ULUSAL",
        "UNUTMA", "USTACA", "UTANMA", "UYANIK", "UYANMA", "UYARMA", "UYUMAK", "UYUMLU",
        "UZAMAK", "UZATMA", "UZAYLI", "UZUNCA", "ÜÇÜNCÜ", "ÜFLEME", "ÜREMEK", "ÜRETİM",
        "ÜRKMEK", "ÜŞÜMEK", "ÜZÜLME", "ÜZÜNTÜ", "VAHŞET", "VAMPİR", "VARLIK", "VASITA",
        "VAZİFE", "VESİLE", "VİCDAN", "VİDALI", "VİTRİN", "VİYOLA", "VOLKAN", "VURGUN",
        "YAHUDİ", "YALNIZ", "YAMALI", "YANGIN", "YANLIŞ", "YAPILI", "YAPRAK", "YARALI",
        "YARDIM", "YASTIK", "YAŞAMA", "YAYGIN", "YAZICI", "YAZLIK", "YEGANE", "YELKEN",
        "YENİCE", "YETERİ", "YIKAMA", "YILDIZ", "YILLIK", "YOĞURT", "YOKLUK", "YOKSUL",
        "YOLSUZ", "YORGAN", "YORGUN", "YORUCU", "YÜKLEM", "YÜKSEK", "YÜRÜME", "YÜZÜCÜ",
        "YÜZYIL", "ZABITA", "ZAHMET", "ZAMANE", "ZANAAT", "ZENGİN", "ZEYTİN", "ZİNCİR",
        "ZİNDAN", "ZORLUK", "ZÜMRÜT", "ZÜRAFA"
    ],
    7: [
        "ABARTMA", "ADAPTÖR", "AĞIRLIK", "AĞLAMAK", "AİLECEK", "AKADEMİ", "AKILLICA",
        "AKILSIZ", "AKIŞKAN", "AKROBAT", "AKSAMAK", "AKTARIM", "AKTARMA", "AKUSTİK",
        "ALACALI", "ALAKALI", "ALÇALMA", "ALDANMA", "ALDATMA", "ALDIRIŞ", "ALDIRMA",
        "ALERJİK", "ALINGAN", "ALINMAK", "ALIŞKAN", "ALIŞMAK", "ALKOLLÜ", "ALMANYA",
        "ALTINCI", "ALTYAPI", "AMBALAJ", "AMBARGO", "AMERİKA", "AMETİST", "AMONYAK",
        "ANADOLU", "ANAYASA", "ANILMAK", "ANKETÖR", "ANLAMAK", "ANLAMLI", "ANLAŞMA",
        "ANLATIM", "ANLATMA", "ANLAYIŞ", "ANORMAL", "ANTALYA", "ANTENLİ", "ARABACI",
        "ARANMAK", "ARAYICI", "ARDIŞIK", "ARGÜMAN", "ARINMAK", "ARITMAK", "ARKADAŞ",
        "ARKALIK", "ARMAĞAN", "ARMATÜR", "ARMONİK", "ARNAVUT", "ARTIRIM", "ARTIRMA",
        "ASANSÖR", "ASİSTAN", "ASPİRİN", "AŞAMALI", "AŞINMAK", "AŞIRMAK", "ATASÖZÜ",
        "ATILGAN", "ATILMAK", "ATIŞMAK", "ATLAMAK", "AVANTAJ", "AVUNMAK", "AVUTMAK",
        "AYARSIZ", "AYIKMAK", "AYILMAK", "AYIRICI", "AYIRMAK", "AYRILIK", "AYRILMA",
        "AYRIMCI", "AYRINTI", "AZALMAK", "AZINLIK", "AZİMKAR", "BABACAN", "BABALIK",
        "BACANAK", "BAĞIMLI", "BAĞIŞÇI", "BAĞIŞIK", "BAĞLAMA", "BAHARAT", "BAHARLI",
        "BAHRİYE", "BAHTSIZ", "BAKILMA", "BAKIMLI", "BAKINMA", "BAKIRCI", "BAKLAVA",
        "BAKTERİ", "BALIKÇI", "BANKACI", "BANKNOT", "BANLİYÖ", "BANYOLU", "BARINAK",
        "BARIŞÇI", "BARIŞIK", "BARIŞMA", "BARİKAT", "BARİTON", "BASAMAK", "BASILMA",
        "BASİRET", "BASKICI", "BAŞKENT", "BAŞVURU", "BATARYA", "BECERME", "BEKARET",
        "BELİRME", "BELİRTİ", "BENZEME", "BENZERİ", "BERABER", "BEREKET", "BESLEME",
        "BESTECİ", "BEYANAT", "BEZELYE", "BEZEMEK", "BİÇİMLİ", "BİLANÇO", "BİLDİRİ",
        "BİLEMEK", "BİLEŞEN", "BİLEŞİK", "BİLEŞİM", "BİLETÇİ", "BİLEZİK", "BİLGİLİ",
        "BİLİŞİM", "BİNEKLİ", "BİYOPSİ", "BLOKNOT", "BOĞAZLI", "BONFİLE", "BORAZAN",
        "BORSACI", "BOŞALIM", "BOŞALMA", "BOŞAMAK", "BOŞANMA", "BOYAMAK", "BOYUNCA",
        "BOZARMA", "BOZULMA", "BOZUŞMA", "BÖCEKLİ", "BÖLÜCÜ", "BÖLÜNME", "BÖLÜŞME",
        "BÖREKÇİ", "BRİFİNG", "BUDAMAK", "BULAMAK", "BULANIK", "BULANTI", "BULAŞIK",
        "BULAŞMA", "BULMACA", "BULUNMA", "BULUŞMA", "BULUTLU", "BUNALIM", "BUNALMA",
        "BUNAMAK", "BURGULU", "BURKMAK", "BURSALI", "BURUŞMA", "BURUŞUK", "BUYURMA",
        "BUZDAĞI", "BUZHANE", "BÜKÜLME", "BÜYÜMEK", "BÜYÜTEÇ", "BÜZÜLME", "CADALOZ",
        "CANAVAR", "CEFAKAR", "CEHALET", "CEMİYET", "CEPHANE", "CEREYAN", "CESARET",
        "CEVAPLI", "CEVİZLİ", "CEZAEVİ", "CİĞERCİ", "CİHAZLI", "CİLVELİ", "CİMRİCE",
        "CİNAYET", "COĞRAFİ", "CURCUNA", "CÜBBELİ", "ÇABUCAK", "ÇABUKÇA", "ÇADIRCI",
        "ÇAĞIRMA", "ÇAKILMA", "ÇAKIŞMA", "ÇALINMA", "ÇALIŞAN", "ÇALIŞMA", "ÇALKAMA",
        "ÇAMURLU", "ÇANTACI", "ÇARESİZ", "ÇARPICI", "ÇATALLI", "ÇATILMA", "ÇATIŞMA",
        "ÇATLAMA", "ÇAYHANE", "ÇAYIRLI", "ÇEKİLİŞ", "ÇEKİLME", "ÇEKİMCE", "ÇEKİMLİ",
        "ÇEKİNCE", "ÇEKİNME", "ÇEKİRGE", "ÇEKİŞME", "ÇEKMECE", "ÇELİKLİ", "ÇELİŞKİ",
        "ÇELİŞME", "ÇEREZCİ", "ÇEŞİTLİ", "ÇEVİRME", "ÇEYİZLİ", "ÇIĞIRMA", "ÇIKARIM",
        "ÇIKARMA", "ÇIKINTI", "ÇINLAMA", "ÇITIRTI", "ÇITLAMA", "ÇİÇEKÇİ", "ÇİÇEKLİ",
        "ÇİĞNEME", "ÇİLECİ", "ÇİLEKLİ", "ÇİMENLİ", "ÇİNİCİ", "ÇİVİLİ", "ÇİZELGE",
        "ÇİZGİLİ", "ÇİZİCİ", "ÇİZİLME", "ÇİZMELİ", "ÇOBANCA", "ÇOCUKÇA", "ÇOCUKLU",
        "ÇOĞALMA", "ÇORAPÇI", "ÇORBACI", "ÇÖKELEK", "ÇÖKERTİ", "ÇÖKÜNTÜ", "ÇÖMELME",
        "ÇÖREKÇİ", "ÇÖREKLİ", "ÇÖZÜCÜ", "ÇÖZÜLME", "ÇÖZÜMLÜ", "ÇUBUKÇU", "ÇUBUKLU",
        "ÇUKURLU", "ÇUVALCI", "ÇUVALLI", "ÇÜRÜTME", "DADANMA", "DAĞILIM", "DAĞILMA",
        "DAĞINIK", "DAĞINTI", "DAĞITIM", "DAĞITMA", "DALALET", "DALGALI", "DAMARLI",
        "DAMGALI", "DAMLAMA", "DANIŞIK", "DANIŞMA", "DARACIK", "DARALMA", "DARBECİ",
        "DARILMA", "DAVETLİ", "DAVULCU", "DAYAKLI", "DAYANAK", "DAYANIK", "DAYANIM",
        "DAYANMA", "DEDELİK", "DEFORME", "DEĞERLİ", "DEĞİNME", "DEĞİŞİK", "DEĞİŞİM",
        "DEĞİŞME", "DELİLİK", "DELİNME", "DELİRME", "DEMETÇİ", "DEMİRCİ", "DEMİRLİ",
        "DEMLEME", "DENETÇİ", "DENETİM", "DENEYİM", "DENEYLİ", "DENGELİ", "DENİZCİ",
        "DENİZLİ", "DENKLEM", "DERLEME", "DERSLİK", "DERTSİZ", "DESENLİ", "DEŞİFRE",
        "DETAYLI", "DEVAMLI", "DEVECİ", "DEVİRME", "DIŞINDA", "DIŞLAMA", "DİJİTAL",
        "DİKELME", "DİKENLİ", "DİKİLME", "DİKİŞLİ", "DİLENCİ", "DİLENME", "DİLİMLİ",
        "DİLİNME", "DİNAMİK", "DİNAMİT", "DİNLEME", "DİPLOMA", "DİREKLİ", "DİRENİM",
        "DİRENİŞ", "DİRENME", "DİRİLİK", "DİRİLİŞ", "DİRİLME", "DİŞLEME", "DİYALOG",
        "DİYANET", "DİZELGE", "DİZİLİŞ", "DİZİLME", "DİZÜSTÜ", "DOĞRAMA", "DOĞRUCU",
        "DOĞUMLU", "DOĞURMA", "DOKTORA", "DOKUNMA", "DOKUNUŞ", "DOLANIM", "DOLANMA",
        "DOLAŞIK", "DOLAŞIM", "DOLAŞMA", "DOLAYLI", "DOLMACI", "DOLULUK", "DOLUNAY",
        "DOMATES", "DONANIM", "DONATIM", "DONATMA", "DOSTLUK", "DOYULMA", "DOYURMA",
        "DÖKÜLME", "DÖKÜMLÜ", "DÖNEMEÇ", "DÖNEMLİ", "DÖNERCİ", "DÖNÜŞÜM", "DÖVMECİ",
        "DÖVÜLME", "DÖVÜNME", "DÖVÜŞÇÜ", "DÖVÜŞME", "DUBLEKS", "DUDAKLI", "DUMANLI",
        "DURULUK", "DURUŞMA", "DUVAKLI", "DUVARCI", "DUVARLI", "DUYARLI", "DUYGULU",
        "DUYULMA", "DUYURMA", "DÜĞMECİ", "DÜĞMELİ", "DÜĞÜMLÜ", "DÜMENLİ", "DÜNYACA",
        "DÜPEDÜZ", "DÜRÜLME", "DÜŞLEME", "DÜŞÜNCE", "DÜŞÜNME", "DÜŞÜNÜR", "DÜŞÜRME",
        "DÜZELME", "DÜZELTİ", "DÜZENEK", "DÜZENLİ", "DÜZMECE", "DÜZYAZI", "EDİLGİN",
        "EDİLME", "EDİNİM", "EDİNME", "EĞİLİŞ", "EĞİLME", "EĞİMLİ", "EĞİTİCİ",
        "EĞİTME", "EĞLENCE", "EĞLENME", "EĞRİLİK", "EĞRİLME", "EHLİYET", "EKİPMAN",
        "EKLENTİ", "EKMEKÇİ", "EKOLOJİ", "EKONOMİ", "EKSİLME", "EKTİRME", "ELDİVEN",
        "ELEMENT", "ELENME", "ELLEME", "ELLİLİ", "ELLİNCİ", "ELMACIK", "ELMASLI",
        "EMİLİM", "EMİLME", "EMİNLİK", "EMLAKÇI", "EMNİYET", "EMZİKLİ", "EMZİRME",
        "ENFEKTE", "ENGELLİ", "ENGİNAR", "ENKAZLI", "ENSTİTÜ", "EPİDEMİ", "ERDEMLİ",
        "ERİŞİM", "ERİŞME", "ERİTME", "ERKEKÇE", "EROZYON", "ERZURUM", "ESENLİK",
        "ESİRLİK", "ESKİME", "ESKİTME", "ESMERCE", "ESRARLI", "EŞEKLİK", "EŞİTLİK",
        "EŞİTSİZ", "EŞLEME", "EŞLEŞME", "EŞLİKÇİ", "ETKİCİ", "ETOBUR", "EVCİLİK",
        "EVHAMLI", "EVLİLİK", "EVRİLME", "EYLEMCİ", "EYLEMLİ", "EZBERCİ", "EZİKLİK",
        "EZİLME", "FABRİKA", "FAİZLİ", "FAKİRCE", "FAKÜLTE", "FANATİK", "FANTEZİ",
        "FARKSIZ", "FASULYE", "FAYDALI", "FAZİLET", "FEDAKAR", "FELÇLİ", "FELSEFE",
        "FENERCİ", "FENERLİ", "FENOMEN", "FERAGAT", "FERAHLI", "FERİBOT", "FESATÇI",
        "FETRET", "FIRÇACI", "FIRÇALI", "FIRINCI", "FIRINLI", "FIRLAMA", "FIRTINA",
        "FISILTI", "FISKİYE", "FITIKLI", "FİGÜRAN", "FİKİRLİ", "FİLDİŞİ", "FİLİZLİ",
        "FİLMCİ", "FİLOZOF", "FİYATLI", "FİZİKÇİ", "FİZİKİ", "FOLKLOR", "FOSİLLİ",
        "FRAGMAN", "FRANSIZ", "FRENLİ", "GAGALI", "GALAKSİ", "GALEYAN", "GANİMET",
        "GARAJCI", "GARANTİ", "GARİBAN", "GAYELİ", "GAYESİZ", "GAZOZCU", "GEBELİK",
        "GECELİK", "GECİKME", "GEÇERLİ", "GEÇİCİ", "GEÇİLME", "GEÇİMLİ", "GEÇİNME",
        "GEÇİRME", "GELENEK", "GELİRLİ", "GELİŞİM", "GELİŞME", "GENÇLİK", "GENELGE",
        "GENETİK", "GENİŞÇE", "GENİZLİ", "GEREKÇE", "GEREKLİ", "GERİLİM", "GERİLME",
        "GERİNME", "GEVREME", "GEVŞEME", "GEYİKLİ", "GEZEGEN", "GEZİLME", "GEZİNME",
        "GEZİNTİ", "GICIRTI", "GIRTLAK", "GİDEREK", "GİDERME", "GİDİŞAT", "GİRİNTİ",
        "GİRİŞİM", "GİRİŞME", "GİTARCI", "GİYİMLİ", "GİZEMLİ", "GİZLEME", "GİZLİCE",
        "GÖBEKLİ", "GÖĞÜSLÜ", "GÖKTAŞI", "GÖKYÜZÜ", "GÖLCÜK", "GÖLGELİ", "GÖMÜLME",
        "GÖNÜLLÜ", "GÖREVLİ", "GÖRGÜLÜ", "GÖRMEZ", "GÖRÜLME", "GÖRÜMCE", "GÖRÜNGE",
        "GÖRÜNME", "GÖRÜNTÜ", "GÖRÜNÜM", "GÖRÜNÜR", "GÖRÜNÜŞ", "GÖRÜŞME", "GÖSTERİ",
        "GÖTÜRME", "GÖVDELİ", "GÖZENEK", "GÖZETİM", "GÖZETME", "GÖZLEME", "GURURLU",
        "GÜBRECİ", "GÜBRELİ", "GÜCENCE", "GÜCENİK", "GÜCENME", "GÜLDÜRÜ", "GÜLMECE",
        "GÜLÜCÜK", "GÜLÜŞME", "GÜMÜŞÇÜ", "GÜMÜŞLÜ", "GÜNEŞLİ", "GÜNEYLİ", "GÜRCÜCE",
        "GÜREŞÇİ", "GÜREŞME", "GÜRLEME", "GÜRÜLTÜ", "GÜVENCE", "GÜVENİR", "GÜVENLİ",
        "GÜVERTE", "GÜZELCE", "HABERCİ", "HABERLİ", "HACİMLİ", "HAKARET", "HAKİKAT",
        "HAKKARI", "HALBUKİ", "HALKALI", "HALKÇI", "HANEDAN", "HARARET", "HARBİYE",
        "HARCAMA", "HARÇLIK", "HARDAL", "HAREKET", "HASATÇI", "HASILAT", "HASIRCI",
        "HAŞLAMA", "HATASIZ", "HATIRLI", "HAVADAR", "HAVADİS", "HAVARİ", "HAVUZCU",
        "HAVUZLU", "HAYALET", "HAYATİ", "HAYIRLI", "HAYRAT", "HAZIRCI", "HECELİ",
        "HELVACI", "HEMŞİRE", "HERALDE", "HESAPLI", "HEVESLİ", "HEYECAN", "HEZİMET",
        "HIRKALI", "HIRLAMA", "HIŞILTI", "HIZARCI", "HİÇLİK", "HİDAYET", "HİLEBAZ",
        "HİLEKAR", "HİMMET", "HİPOTEZ", "HİSSLİ", "HİSTERİ", "HİTABET", "HOBİCİ",
        "HOLDİNG", "HOLİGAN", "HORLAMA", "HORTLAK", "HOŞGÖRÜ", "HOŞLUK", "HUBUBAT",
        "HUKUKÇU", "HURDACI", "HUSUMET", "HUZURLU", "HÜKÜMET", "HÜKÜMLÜ", "HÜLYALI",
        "HÜNERLİ", "HÜZÜNLÜ", "IHLAMUR", "ILIKÇA", "ISIRGAN", "ISIRIK", "ISIRMA",
        "ISITICI", "ISITMA", "ISKARTA", "ISLIKÇI", "ISRARCI", "ISRARLI", "IŞIKÇI",
        "IŞIKLI", "IŞILTI", "İÇERME", "İÇİLME", "İÇİRME", "İÇKİLİ", "İDARELİ",
        "İDDİACI", "İDDİALI", "İDMANCI", "İDMANLI", "İFFETLİ", "İĞNECİ", "İĞNELİ",
        "İĞRENME", "İHBARCI", "İHRACAT", "İHTİLAL", "İHTİMAL", "İHTİRAS", "İHTİYAÇ",
        "İKİZLİK", "İKLİMLİ", "İKTİDAR", "İKTİSAT", "İLETKEN", "İLETME", "İLİKLİ",
        "İLİŞİK", "İLİŞME", "İLKELİ", "İLKOKUL", "İLTİFAT", "İLTİHAP", "İMANSIZ",
        "İMRENME", "İMTİHAN", "İMTİYAZ", "İNANÇLI", "İNANIR", "İNCELME", "İNCİLİ",
        "İNCİNME", "İNCİTME", "İNDİRİM", "İNDİRME", "İNGİLİZ", "İNİLTİ", "İNİŞLİ",
        "İNKARCI", "İNKILAP", "İNLEME", "İNSAFLI", "İNSANCA", "İNTİHAR", "İNTİKAL",
        "İNTİKAM", "İNTİZAM", "İRADELİ", "İRFANLI", "İRİLİK", "İRKİLME", "İRMİKLİ",
        "İRTİBAT", "İSİMSİZ", "İSKELET", "İSKONTO", "İSPANYA", "İSPATLI", "İSPİRTO",
        "İSTEKLİ", "İSTEMLİ", "İSTENME", "İSTİNAT", "İSTİSNA", "İSYANCI", "İŞÇİLİK",
        "İŞGALCİ", "İŞKEMBE", "İŞKENCE", "İŞKİLLİ", "İŞLETİM", "İŞLETME", "İŞPORTA",
        "İŞTAHLI", "İŞTİRAK", "İTİLME", "İTİŞME", "İTTİFAK", "İYİMSER", "İZAHLI",
        "İZİNSİZ", "İZLENİM", "İZLEYİŞ", "İZMARİT", "JAPONYA", "JELATİN", "JENERİK",
        "JEOLOG", "JEOLOJİ", "JİGOLO", "KABAHAT", "KABALIK", "KABARMA", "KABARTI",
        "KABLOLU", "KABUKLU", "KABURGA", "KAÇAKÇI", "KAÇAMAK", "KAÇINMA", "KAÇIRMA",
        "KAÇIŞMA", "KADAVRA", "KADAYIF", "KADINCA", "KADROLU", "KAFADAR", "KAFESÇİ",
        "KAFESLİ", "KAĞITÇI", "KAĞITLI", "KAHVECİ", "KALAMAR", "KALAYCI", "KALAYLI",
        "KALEMCİ", "KALINCA", "KALIPLI", "KALITIM", "KALİBRE", "KALKMA", "KALPSİZ",
        "KAMELYA", "KAMERUN", "KAMİYON", "KAMPANA", "KAMUOYU", "KAMUSAL", "KANARYA",
        "KANATLI", "KANCALI", "KANGURU", "KANITLI", "KANUNEN", "KAPAKLI", "KAPANIK",
        "KAPANMA", "KAPATMA", "KAPILMA", "KAPINMA", "KAPIŞMA", "KAPİTAL", "KAPLAMA",
        "KAPLICA", "KAPORTA", "KAPÜŞON", "KARADUT", "KARAGÖZ", "KARAKOL", "KARAMEL",
        "KARARMA", "KARARTI", "KARAVAN", "KARAYEL", "KARINCA", "KARIŞIK", "KARIŞIM",
        "KARIŞMA", "KARİDES", "KARİZMA", "KARLAMA", "KARMAŞA", "KARYOLA", "KASAPÇI",
        "KASETLİ", "KASILMA", "KASINTI", "KASIRGA", "KAŞARLI", "KAŞIKÇI", "KAŞINMA",
        "KAŞINTI", "KATALOG", "KATILIM", "KATILMA", "KATKILI", "KATLAMA", "KATLİAM",
        "KAVANOZ", "KAVGACI", "KAVİSLİ", "KAVLAMA", "KAVRAMA", "KAVUŞMA", "KAYAKÇI",
        "KAYALI", "KAYALIK", "KAYIKÇI", "KAYINÇO", "KAYITLI", "KAYNAMA", "KAYNANA",
        "KAYNATA", "KAYSERİ", "KAZANMA", "KAZIKÇI", "KAZIKLI", "KAZILMA", "KAZIMA",
        "KAZINMA", "KEBAPÇI", "KEÇELİ", "KEDİLİ", "KEFALET", "KEFENLİ", "KEKİKLİ",
        "KEMANCI", "KEMENÇE", "KEMERLİ", "KEMİKLİ", "KENARLI", "KENDİNE", "KENETLİ",
        "KEPÇECİ", "KEPEKLİ", "KERAMET", "KERESTE", "KESİLME", "KESİNTİ", "KESİŞİM",
        "KESİŞME", "KESTANE", "KETENCİ", "KETENLİ", "KEYİFLİ", "KICIRTI", "KIDEMLİ",
        "KIKIRTI", "KILAVUZ", "KILIFLI", "KILIKLI", "KILIÇLI", "KIPIRTI", "KIRILIM",
        "KIRILMA", "KIRINTI", "KIRITMA", "KIRKLIK", "KIRKMA", "KIRLENT", "KIRMIZI",
        "KIRPMA", "KISALMA", "KISILMA", "KISINTI", "KISITLI", "KISKANÇ", "KISLIK",
        "KISMEN", "KIVIRMA", "KIYAFET", "KIYAMET", "KIYILMA", "KIZAKÇI", "KIZAMIK",
        "KIZARIK", "KIZARMA", "KIZARTI", "KIZILAY", "KIZLIK", "KİBARCA", "KİBİRLİ",
        "KİFAYET", "KİLİMCI", "KİLİTLİ", "KİMYACI", "KİNETİK", "KİRALIK", "KİRAZLI",
        "KİREÇÇİ", "KİREÇLİ", "KİREMİT", "KİRİŞLİ", "KİRPİLİ", "KİŞİSEL", "KİŞİLİK",
        "KİŞNEME", "KİTAPÇI", "KLARNET", "KLORLU", "KOCALIK", "KOCAMAN", "KOÇBAŞI",
        "KODAMAN", "KODLAMA", "KOĞUŞLU", "KOKARCA", "KOKMUŞ", "KOKOREÇ", "KOKTEYL",
        "KOKULU", "KOKUSUZ", "KOLAJEN", "KOLAYCA", "KOLÇAK", "KOLEJLİ", "KOLONYA",
        "KOLSUZ", "KOMANDO", "KOMİSER", "KOMPAKT", "KOMPOST", "KOMPRES", "KOMUTAN",
        "KONAKÇI", "KONFETİ", "KONTRAT", "KONTROL", "KONTUR", "KONUKÇU", "KONULMA",
        "KONUŞMA", "KOPARMA", "KOPÇALI", "KOPUŞMA", "KOPYACI", "KORELİ", "KORİDOR",
        "KORKULU", "KORKUNÇ", "KORUNAK", "KORUNMA", "KORUNUM", "KOŞULLU", "KOŞULMA",
        "KOŞUŞMA", "KOTLAMA", "KOVULMA", "KOYULMA", "KOYULUK", "KOYUNCU", "KOZALAK",
        "KÖFTELİ", "KÖHNEME", "KÖKENLİ", "KÖKLÜK", "KÖKSÜZ", "KÖMÜRCÜ", "KÖMÜRLÜ",
        "KÖPEKÇİ", "KÖPEKLİ", "KÖPRÜLÜ", "KÖPÜKLÜ", "KÖPÜRME", "KÖRELME", "KÖRLÜK",
        "KÖRPECE", "KÖRÜKLÜ", "KÖTÜCÜL", "KÖTÜLÜK", "KÖYLÜCE", "KRALİÇE", "KRALLIK",
        "KREDİLİ", "KREMSİ", "KREŞÇİ", "KRİSTAL", "KUBBELİ", "KUDURMA", "KUDÜSLÜ",
        "KUKLACI", "KULAKLI", "KULPLU", "KUMANDA", "KUMANYA", "KUMARCI", "KUMAŞÇI",
        "KUMAŞLI", "KUMBARA", "KUMLUK", "KUNDURA", "KUPONLU", "KURALLI", "KURDELA",
        "KURGUCU", "KURMACA", "KURŞUNİ", "KURTÇUK", "KURTLU", "KURULMA", "KURUMLU",
        "KURUNTU", "KURUŞLU", "KURUTMA", "KUSURLU", "KUŞAKLI", "KUŞATMA", "KUŞBAŞI",
        "KUŞKUCU", "KUŞKULU", "KUTLAMA", "KUTSAMA", "KUTUCUK", "KUTUPLU", "KUYUCU",
        "KUYUMCU", "KUZEYLİ", "KÜÇÜLME", "KÜFÜRLÜ", "KÜKREME", "KÜLAHLI", "KÜMELİ",
        "KÜPELİ", "KÜREKÇİ", "KÜRESEL", "KÜSÜLÜ", "KÜTLELİ", "KÜTÜKLÜ"
    ]
};

const TARGET_POOLS = { 4: [], 5: [], 6: [], 7: [] };
const VALID_DICTIONARY = { 4: new Set(), 5: new Set(), 6: new Set(), 7: new Set() };

function addWordsToDictionary(wordsArray, isTargetEligible = true) {
    for (const raw of wordsArray) {
        const w = toTurkishUpper(raw);
        const len = w.length;
        if (len >= 4 && len <= 7 && TR_REGEX.test(w)) {
            if (!VALID_DICTIONARY[len].has(w)) {
                VALID_DICTIONARY[len].add(w);
                if (isTargetEligible) {
                    TARGET_POOLS[len].push(w);
                }
            }
        }
    }
}

[4, 5, 6, 7].forEach(len => addWordsToDictionary(CURATED_WORDS[len], true));

async function loadExtendedDictionary() {
    // RAM kullanımını düşük tutmak için sadece en temiz ve yeterli tek sözlük kaynağını yüklüyoruz
    const urls = [
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/ortak_kelimeler.txt'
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
    console.log(`📚 ${loadedSources} Türkçe sözlük kaynağı yüklendi (RAM dostu). Toplam doğrulama kelimesi: ${totalWords}`);
}

const STEP_PRIZES = { 4: 1000, 5: 2000, 6: 3500, 7: 5000 };

function buildTournamentSchedule(starterIndex) {
    const opp = 1 - starterIndex;
    const steps = [];

    for (let i = 0; i < 6; i++) {
        steps.push({
            stage: 1,
            stageTitle: '1. ETAP • 4 HARF (ÇALMA YOK)',
            type: 'solo_no_steal',
            wordLength: 4,
            playerIndex: i % 2 === 0 ? starterIndex : opp,
            basePrize: 1000
        });
    }

    for (let i = 0; i < 6; i++) {
        steps.push({
            stage: 2,
            stageTitle: '2. ETAP • 5 HARF (ÇALMA VAR)',
            type: 'solo_steal',
            wordLength: 5,
            playerIndex: i % 2 === 0 ? starterIndex : opp,
            basePrize: 2000
        });
    }

    for (let i = 0; i < 4; i++) {
        steps.push({
            stage: 3,
            stageTitle: '3. ETAP • ORTAK 5 HARF',
            type: 'shared_decay',
            wordLength: 5,
            playerIndex: i % 2 === 0 ? starterIndex : opp,
            basePrize: 3000
        });
    }

    for (let i = 0; i < 4; i++) {
        steps.push({
            stage: 4,
            stageTitle: '4. ETAP • ORTAK 6 HARF',
            type: 'shared_decay',
            wordLength: 6,
            playerIndex: i % 2 === 0 ? starterIndex : opp,
            basePrize: 3000
        });
    }

    return steps;
}

app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        const cleanUser = String(username || '').trim();
        if (cleanUser.length < 3 || cleanUser.length > 16 || !password || password.length < 4) {
            return res.status(400).json({ error: 'Kullanıcı adı 3-16 karakter, şifre en az 4 karakter olmalıdır.' });
        }

        const lower = cleanUser.toLocaleLowerCase('tr-TR');
        const passwordHash = await bcrypt.hash(password, 10);

        if (useMongo) {
            const existing = await UserModel.findOne({ usernameLower: lower });
            if (existing) {
                return res.status(409).json({ error: 'Bu kullanıcı adı zaten var.' });
            }
            const isTolgaAdmin = ADMIN_USERS.has(lower);
            const user = await UserModel.create({
                username: cleanUser,
                usernameLower: lower,
                passwordHash,
                isAdmin: isTolgaAdmin,
                loginCount: 1,
                lastLoginAt: new Date(),
                loginHistory: [new Date()]
            });
            const token = jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: '30d' });
            return res.json({ token, user: formatUserStats(user) });
        } else {
            if (memoryUsers.has(lower)) {
                return res.status(409).json({ error: 'Bu kullanıcı adı zaten var.' });
            }
            const isTolgaAdmin = ADMIN_USERS.has(lower);
            const nowDate = new Date();
            const userObj = {
                username: cleanUser,
                passwordHash,
                isAdmin: isTolgaAdmin,
                loginCount: 1,
                lastLoginAt: nowDate,
                loginHistory: [nowDate],
                wins: 0,
                gamesPlayed: 0,
                wordsSolvedTotal: 0,
                wordsSolved4: 0,
                wordsSolved5: 0,
                wordsSolved6: 0,
                wordsSolved7: 0,
                wrongAttempts: 0
            };
            memoryUsers.set(lower, userObj);
            const token = jwt.sign({ username: cleanUser }, JWT_SECRET, { expiresIn: '30d' });
            return res.json({ token, user: formatUserStats(userObj) });
        }
    } catch (err) {
        if (err && err.code === 11000) {
            return res.status(409).json({ error: 'Bu kullanıcı adı zaten var.' });
        }
        res.status(500).json({ error: 'Kayıt sırasında sunucu hatası oluştu.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Kullanıcı adı ve şifre giriniz.' });
        }
        const lower = username.trim().toLocaleLowerCase('tr-TR');

        if (useMongo) {
            const user = await UserModel.findOne({ usernameLower: lower });
            if (!user) return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
            const valid = await bcrypt.compare(password, user.passwordHash);
            if (!valid) return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });

            if (ADMIN_USERS.has(lower) && !user.isAdmin) {
                user.isAdmin = true;
            }
            const nowDate = new Date();
            user.loginCount = (user.loginCount || 0) + 1;
            user.lastLoginAt = nowDate;
            if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
            user.loginHistory.unshift(nowDate);
            if (user.loginHistory.length > 100) user.loginHistory = user.loginHistory.slice(0, 100);
            await user.save();

            const token = jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: '30d' });
            return res.json({ token, user: formatUserStats(user) });
        } else {
            const user = memoryUsers.get(lower);
            if (!user) return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
            const valid = await bcrypt.compare(password, user.passwordHash);
            if (!valid) return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });

            if (ADMIN_USERS.has(lower)) {
                user.isAdmin = true;
            }
            const nowDate = new Date();
            user.loginCount = (user.loginCount || 0) + 1;
            user.lastLoginAt = nowDate;
            if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
            user.loginHistory.unshift(nowDate);
            if (user.loginHistory.length > 100) user.loginHistory = user.loginHistory.slice(0, 100);

            const token = jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: '30d' });
            return res.json({ token, user: formatUserStats(user) });
        }
    } catch (err) {
        res.status(500).json({ error: 'Giriş sırasında sunucu hatası oluştu.' });
    }
});

app.get('/api/me', async (req, res) => {
    try {
        const auth = req.headers.authorization || '';
        const token = auth.replace('Bearer ', '');
        const decoded = jwt.verify(token, JWT_SECRET);
        const lower = decoded.username.trim().toLocaleLowerCase('tr-TR');

        if (useMongo) {
            const nowDate = new Date();
            const user = await UserModel.findOneAndUpdate(
                { usernameLower: lower },
                {
                    $inc: { loginCount: 1 },
                    $set: { lastLoginAt: nowDate },
                    $push: { loginHistory: { $each: [nowDate], $position: 0, $slice: 100 } }
                },
                { new: true }
            );
            if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
            return res.json({ user: formatUserStats(user) });
        } else {
            const user = memoryUsers.get(lower);
            if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
            const nowDate = new Date();
            user.loginCount = (user.loginCount || 0) + 1;
            user.lastLoginAt = nowDate;
            if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
            user.loginHistory.unshift(nowDate);
            if (user.loginHistory.length > 100) user.loginHistory = user.loginHistory.slice(0, 100);
            return res.json({ user: formatUserStats(user) });
        }
    } catch (err) {
        res.status(401).json({ error: 'Geçersiz oturum.' });
    }
});

// Tek kişilik mod için TDK sözlük kontrol uç noktası
app.get('/api/check-word', (req, res) => {
    const word = toTurkishUpper(req.query.word || '');
    const len = word.length;
    if (len < 4 || len > 7 || !TR_REGEX.test(word)) {
        return res.json({ valid: false });
    }
    const isValid = VALID_DICTIONARY[len] && VALID_DICTIONARY[len].has(word);
    return res.json({ valid: Boolean(isValid) });
});

// ============================================================================
// LİDERLİK TABLOSU (GENEL HAFTALIK/AYLIK + 120 SN HIZLI YARIŞ GÜN/HAFTA)
// ============================================================================
function getStartOfPeriod(period) {
    const now = new Date();
    if (period === 'day') {
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    if (period === 'week') {
        return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    }
    if (period === 'month') {
        return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }
    return new Date(0);
}

app.get('/api/leaderboard/general', async (req, res) => {
    try {
        const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'week';
        const since = getStartOfPeriod(period);

        let users = [];
        if (useMongo) {
            users = await UserModel.find({}, { username: 1, solvedEvents: 1, wordsSolvedTotal: 1 }).lean();
        } else {
            users = Array.from(memoryUsers.values());
        }

        const ranking = users.map(u => {
            const totalAllTime = u.wordsSolvedTotal || 0;
            const events = Array.isArray(u.solvedEvents) ? u.solvedEvents : [];
            const periodCount = period === 'all'
                ? totalAllTime
                : events.filter(d => new Date(d) >= since).length;
            return {
                username: u.username,
                score: periodCount,
                totalAllTime
            };
        })
            .filter(item => item.score > 0 || item.totalAllTime > 0)
            .sort((a, b) => (b.score - a.score) || (b.totalAllTime - a.totalAllTime))
            .slice(0, 50);

        res.json({ period, ranking });
    } catch (err) {
        res.status(500).json({ error: 'Genel liderlik tablosu alınamadı.' });
    }
});

app.get('/api/leaderboard/rush', async (req, res) => {
    try {
        const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'week';
        const len = [4, 5, 6, 7].includes(Number(req.query.len)) ? Number(req.query.len) : 4;
        const since = getStartOfPeriod(period);

        let rows = [];
        if (useMongo) {
            const query = { wordLength: len };
            if (period !== 'all') {
                query.createdAt = { $gte: since };
            }
            rows = await RushScoreModel.find(query).lean();
        } else {
            rows = memoryRushScores.filter(r => r.wordLength === len && (period === 'all' || new Date(r.createdAt) >= since));
        }

        // Her kullanıcının o dönemdeki en yüksek skorunu al
        const bestByUser = new Map();
        for (const r of rows) {
            const key = (r.usernameLower || r.username || '').toLowerCase();
            const prev = bestByUser.get(key);
            if (!prev || r.score > prev.score || (r.score === prev.score && new Date(r.createdAt) > new Date(prev.createdAt))) {
                bestByUser.set(key, {
                    username: r.username,
                    score: r.score,
                    wordLength: r.wordLength,
                    createdAt: r.createdAt
                });
            }
        }

        const ranking = Array.from(bestByUser.values())
            .sort((a, b) => b.score - a.score || new Date(a.createdAt) - new Date(b.createdAt))
            .slice(0, 50);

        res.json({ period, len, ranking });
    } catch (err) {
        res.status(500).json({ error: 'Hızlı yarış liderlik tablosu alınamadı.' });
    }
});

app.post('/api/rush-score', async (req, res) => {
    try {
        const auth = req.headers.authorization || '';
        const token = auth.replace('Bearer ', '');
        const decoded = jwt.verify(token, JWT_SECRET);
        const username = decoded.username;
        const usernameLower = username.trim().toLocaleLowerCase('tr-TR');
        const wordLength = [4, 5, 6, 7].includes(Number(req.body.wordLength)) ? Number(req.body.wordLength) : 4;
        const score = Math.max(0, Math.min(200, Math.floor(Number(req.body.score) || 0)));

        if (score <= 0) {
            return res.json({ ok: true, saved: false });
        }

        if (useMongo) {
            await RushScoreModel.create({ username, usernameLower, wordLength, score, createdAt: new Date() });
        } else {
            memoryRushScores.push({ username, usernameLower, wordLength, score, createdAt: new Date() });
        }
        res.json({ ok: true, saved: true });
    } catch (err) {
        res.status(401).json({ error: 'Skor kaydedilemedi.' });
    }
});

// Kullanıcının 120 sn hızlı yarış kişisel rekorunu getir
app.get('/api/rush-best', async (req, res) => {
    try {
        const auth = req.headers.authorization || '';
        const token = auth.replace('Bearer ', '');
        const decoded = jwt.verify(token, JWT_SECRET);
        const usernameLower = decoded.username.trim().toLocaleLowerCase('tr-TR');
        const len = [4, 5, 6, 7].includes(Number(req.query.len)) ? Number(req.query.len) : 4;

        let bestScore = 0;
        if (useMongo) {
            const top = await RushScoreModel.findOne({ usernameLower, wordLength: len }).sort({ score: -1 }).lean();
            bestScore = top ? top.score : 0;
        } else {
            const mine = memoryRushScores.filter(r => r.usernameLower === usernameLower && r.wordLength === len);
            bestScore = mine.reduce((max, r) => Math.max(max, r.score || 0), 0);
        }
        res.json({ len, bestScore });
    } catch (err) {
        res.status(401).json({ error: 'Rekor alınamadı.' });
    }
});

// ============================================================================
// ADMİN YETKİ DOĞRULAMA VE YÖNETİM UÇ NOKTALARI
// ============================================================================
async function requireAdmin(req, res, next) {
    try {
        const auth = req.headers.authorization || '';
        const token = auth.replace('Bearer ', '');
        const decoded = jwt.verify(token, JWT_SECRET);
        const lower = decoded.username.toLowerCase();

        if (useMongo) {
            const user = await UserModel.findOne({ usernameLower: lower });
            if (!user || !checkIsAdmin(user)) {
                return res.status(403).json({ error: 'Bu alana sadece admin erişebilir.' });
            }
            req.adminUser = user;
            return next();
        } else {
            const user = memoryUsers.get(lower);
            if (!user || !checkIsAdmin(user)) {
                return res.status(403).json({ error: 'Bu alana sadece admin erişebilir.' });
            }
            req.adminUser = user;
            return next();
        }
    } catch (err) {
        return res.status(401).json({ error: 'Yetkisiz erişim.' });
    }
}

app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    try {
        let usersList = [];
        if (useMongo) {
            const allUsers = await UserModel.find({}).sort({ wins: -1, wordsSolvedTotal: -1 }).lean();
            usersList = allUsers.map(formatUserStats);
        } else {
            usersList = Array.from(memoryUsers.values()).map(formatUserStats);
        }

        const activeRooms = Array.from(rooms.values()).map(r => ({
            roomCode: r.roomCode,
            status: r.status,
            gameMode: r.gameMode,
            roundsPlayed: r.roundsPlayed,
            totalRounds: r.totalRounds,
            players: r.players.map(p => ({ username: p.username, matchScore: p.matchScore }))
        }));

        const dictionaryCount =
            VALID_DICTIONARY[4].size +
            VALID_DICTIONARY[5].size +
            VALID_DICTIONARY[6].size +
            VALID_DICTIONARY[7].size;

        res.json({
            users: usersList,
            rooms: activeRooms,
            dictionaryCount
        });
    } catch (err) {
        res.status(500).json({ error: 'Admin verileri alınamadı.' });
    }
});

app.delete('/api/admin/rooms/:roomCode', requireAdmin, (req, res) => {
    const code = String(req.params.roomCode || '').trim();
    const room = rooms.get(code);
    if (!room) {
        return res.status(404).json({ error: 'Oda bulunamadı.' });
    }
    clearRoomTimer(room);
    io.to(code).emit('opponent_left', 'Bu oda yönetici tarafından sonlandırıldı.');
    rooms.delete(code);
    res.json({ ok: true });
});

app.post('/api/admin/set-role', requireAdmin, async (req, res) => {
    try {
        const targetLower = String(req.body.username || '').trim().toLowerCase();
        const makeAdmin = Boolean(req.body.isAdmin);
        if (!targetLower) return res.status(400).json({ error: 'Kullanıcı adı gerekli.' });

        if (useMongo) {
            await UserModel.updateOne({ usernameLower: targetLower }, { $set: { isAdmin: makeAdmin } });
        } else {
            const u = memoryUsers.get(targetLower);
            if (u) u.isAdmin = makeAdmin;
        }
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: 'Yetki güncellenemedi.' });
    }
});

const rooms = new Map();

function generateRoomCode() {
    let code = '';
    do {
        code = String(Math.floor(100000 + Math.random() * 900000));
    } while (rooms.has(code));
    return code;
}

function pickWordForRoom(room, len) {
    const pool = TARGET_POOLS[len] || TARGET_POOLS[5];
    let candidates = pool.filter(w => !room.usedWords.has(w));
    if (candidates.length === 0) {
        room.usedWords.clear();
        candidates = pool;
    }
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    room.usedWords.add(chosen);
    return chosen;
}

function evaluateGuess(guess, target) {
    const len = target.length;
    const result = new Array(len).fill('absent');
    const targetChars = target.split('');
    const guessChars = guess.split('');
    const freq = {};

    for (let i = 0; i < len; i++) {
        freq[targetChars[i]] = (freq[targetChars[i]] || 0) + 1;
    }
    for (let i = 0; i < len; i++) {
        if (guessChars[i] === targetChars[i]) {
            result[i] = 'correct';
            freq[guessChars[i]]--;
        }
    }
    for (let i = 0; i < len; i++) {
        if (result[i] !== 'correct' && freq[guessChars[i]] > 0) {
            result[i] = 'present';
            freq[guessChars[i]]--;
        }
    }
    return result;
}

function sanitizeRoomForClient(room) {
    const currentStep = room.gameMode === 'tournament' && room.tournamentSchedule
        ? room.tournamentSchedule[room.roundsPlayed] || null
        : null;

    let currentQuestionPrize = null;
    if (currentStep) {
        if (currentStep.type === 'shared_decay') {
            currentQuestionPrize = Math.max(1000, 3000 - (room.guesses.length * 500));
        } else {
            currentQuestionPrize = currentStep.basePrize;
        }
    }

    return {
        roomCode: room.roomCode,
        status: room.status,
        gameMode: room.gameMode || 'classic',
        wordLengthMode: room.wordLengthMode,
        totalRounds: room.totalRounds,
        roundsPlayed: room.roundsPlayed,
        isOvertime: room.isOvertime || false,
        rematchRequestedBy: room.rematchRequestedBy || null,
        rematchSettings: room.rematchSettings || null,
        wordLength: room.wordLength,
        activePlayerIndex: room.activePlayerIndex,
        isSteal: room.isSteal,
        lockedToOnePlayer: room.lockedToOnePlayer || false,
        turnTimeLeft: room.turnTimeLeft,
        guesses: room.guesses,
        knownCorrect: room.knownCorrect,
        bannerMsg: room.bannerMsg,
        revealedWord: room.status === 'REVEAL' ? room.secretWord : null,
        winnerUsername: room.winnerUsername || null,
        tournamentStageTitle: currentStep ? currentStep.stageTitle : null,
        currentQuestionPrize,
        playedWords: room.playedWords || [],
        players: room.players.map(p => ({
            username: p.username,
            matchScore: p.matchScore,
            connected: p.connected
        }))
    };
}

function broadcastRoomState(room) {
    io.to(room.roomCode).emit('room_state', sanitizeRoomForClient(room));
}

function clearRoomTimer(room) {
    if (room.timerId) {
        clearInterval(room.timerId);
        room.timerId = null;
    }
}

function getNextRoundWordLength(room) {
    if (room.wordLengthMode !== 'mix') {
        return Number(room.wordLengthMode);
    }
    const pairIndex = Math.floor(room.roundsPlayed / 2);
    if (!room.mixPairLengths[pairIndex]) {
        const opts = [4, 5, 6, 7];
        room.mixPairLengths[pairIndex] = opts[Math.floor(Math.random() * opts.length)];
    }
    return room.mixPairLengths[pairIndex];
}

function startTurn(room, playerIndex, isSteal = false, customBanner = '') {
    clearRoomTimer(room);

    if (room.gameMode === 'tournament') {
        if (!isSteal) {
            if (room.roundsPlayed >= room.totalRounds) {
                checkMatchEndOrOvertime(room);
                return;
            }

            const step = room.tournamentSchedule[room.roundsPlayed];
            const len = step.wordLength;

            room.wordLength = len;
            room.secretWord = pickWordForRoom(room, len);
            room.guesses = [];
            room.knownCorrect = new Array(len).fill(null);
            room.knownCorrect[0] = room.secretWord[0];
            room.activePlayerIndex = step.playerIndex;
            room.isSteal = false;
            room.lockedToOnePlayer = false;
            room.status = 'PLAYING';

            if (step.type === 'shared_decay') {
                room.turnTimeLeft = 15;
                room.bannerMsg = customBanner || `${step.stageTitle} • 1. DENEME (3.000 ₺): ${room.players[step.playerIndex].username}`;
            } else {
                room.turnTimeLeft = 45;
                const stealInfo = step.type === 'solo_no_steal' ? 'Çalma Yok' : 'Çalma Var';
                room.bannerMsg = customBanner || `${step.stageTitle} (${step.basePrize.toLocaleString('tr-TR')} ₺ • ${stealInfo}) — ${room.players[step.playerIndex].username}`;
            }
        } else {
            const step = room.tournamentSchedule[room.roundsPlayed];
            room.activePlayerIndex = playerIndex;
            room.turnTimeLeft = 15;
            room.status = 'PLAYING';

            if (step.type === 'shared_decay') {
                const attemptNo = room.guesses.length + 1;
                const nextPrize = Math.max(1000, 3000 - (room.guesses.length * 500));
                const lockTag = room.lockedToOnePlayer ? '🔒 KALAN HAKLAR: ' : '';
                room.bannerMsg = customBanner || `${lockTag}${attemptNo}. DENEME (${nextPrize.toLocaleString('tr-TR')} ₺): ${room.players[playerIndex].username}`;
            } else {
                room.isSteal = true;
                room.bannerMsg = customBanner || `⚡ ÇALMA HAKKI (${step.basePrize.toLocaleString('tr-TR')} ₺): ${room.players[playerIndex].username}!`;
            }
        }

        broadcastRoomState(room);

        room.timerId = setInterval(() => {
            if (room.status !== 'PLAYING') return;
            room.turnTimeLeft -= 1;
            io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });

            if (room.turnTimeLeft <= 0) {
                clearRoomTimer(room);
                const step = room.tournamentSchedule[room.roundsPlayed];
                const timedOutPlayer = room.players[room.activePlayerIndex];

                if (timedOutPlayer) {
                    recordPlayerStatEvent(timedOutPlayer.username, { wrongCount: 1 }).then(updated => {
                        if (updated && timedOutPlayer.socketId) {
                            io.to(timedOutPlayer.socketId).emit('profile_updated', updated);
                        }
                    });
                }

                if (step.type === 'solo_no_steal') {
                    resolveRoundAndAdvance(room, false, null, '⏱️ SÜRE DOLDU! HAK GİTTİ, YENİ KELİME GELİYOR');
                } else if (step.type === 'solo_steal') {
                    if (!room.isSteal) {
                        const opponentIdx = 1 - room.activePlayerIndex;
                        startTurn(room, opponentIdx, true, `⏱️ SÜRE DOLDU! ÇALMA HAKKI (${step.basePrize.toLocaleString('tr-TR')} ₺): ${room.players[opponentIdx].username}`);
                    } else {
                        resolveRoundAndAdvance(room, false, null, '⏱️ ÇALMA SÜRESİ DOLDU!');
                    }
                } else if (step.type === 'shared_decay') {
                    room.guesses.push({
                        word: '⏱'.repeat(room.wordLength),
                        statuses: new Array(room.wordLength).fill('invalid'),
                        by: timedOutPlayer ? timedOutPlayer.username : ''
                    });

                    if (room.guesses.length >= 5) {
                        resolveRoundAndAdvance(room, false, null, '⏱️ SÜRE DOLDU! KİMSE BİLEMEDİ');
                    } else if (!room.lockedToOnePlayer) {
                        room.lockedToOnePlayer = true;
                        const opponentIdx = 1 - room.activePlayerIndex;
                        const rem = 5 - room.guesses.length;
                        startTurn(room, opponentIdx, true, `⏱️ SÜRE DOLDU! KALAN ${rem} HAK ${room.players[opponentIdx].username}'DE!`);
                    } else {
                        resolveRoundAndAdvance(room, false, null, `⏱️ ${timedOutPlayer ? timedOutPlayer.username : 'OYUNCU'} DA SÜREYİ AŞTI! TUR BİTTİ`);
                    }
                }
            }
        }, 1000);
        return;
    }

    if (room.gameMode === 'shared') {
        if (!isSteal) {
            if (room.roundsPlayed >= room.totalRounds) {
                checkMatchEndOrOvertime(room);
                return;
            }

            const len = getNextRoundWordLength(room);
            const starterIndex = (room.matchStarterIndex + room.roundsPlayed) % 2;

            room.wordLength = len;
            room.secretWord = pickWordForRoom(room, len);
            room.guesses = [];
            room.knownCorrect = new Array(len).fill(null);
            room.knownCorrect[0] = room.secretWord[0];
            room.activePlayerIndex = starterIndex;
            room.isSteal = false;
            room.lockedToOnePlayer = false;
            room.turnTimeLeft = 15;
            room.status = 'PLAYING';
            const prefix = room.isOvertime ? '🔥 UZATMA: ' : '';
            room.bannerMsg = customBanner || `${prefix}ORTAK KELİME (${len}H) • 1. TAHMİN: ${room.players[starterIndex].username}`;
        } else {
            room.activePlayerIndex = playerIndex;
            room.turnTimeLeft = 15;
            room.status = 'PLAYING';
            const attemptNo = room.guesses.length + 1;
            const lockTag = room.lockedToOnePlayer ? '🔒 KALAN HAKLAR: ' : '';
            room.bannerMsg = customBanner || `${lockTag}${attemptNo}. TAHMİN (15 SN): ${room.players[playerIndex].username}`;
        }

        broadcastRoomState(room);

        room.timerId = setInterval(() => {
            if (room.status !== 'PLAYING') return;
            room.turnTimeLeft -= 1;
            io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });

            if (room.turnTimeLeft <= 0) {
                clearRoomTimer(room);
                const timedOutPlayer = room.players[room.activePlayerIndex];
                if (timedOutPlayer) {
                    recordPlayerStatEvent(timedOutPlayer.username, { wrongCount: 1 }).then(updated => {
                        if (updated && timedOutPlayer.socketId) {
                            io.to(timedOutPlayer.socketId).emit('profile_updated', updated);
                        }
                    });
                }

                room.guesses.push({
                    word: '⏱'.repeat(room.wordLength),
                    statuses: new Array(room.wordLength).fill('invalid'),
                    by: timedOutPlayer ? timedOutPlayer.username : ''
                });

                if (room.guesses.length >= 5) {
                    resolveRoundAndAdvance(room, false, null, '⏱️ SÜRE DOLDU! KİMSE BİLEMEDİ');
                } else if (!room.lockedToOnePlayer) {
                    room.lockedToOnePlayer = true;
                    const opponentIdx = 1 - room.activePlayerIndex;
                    const rem = 5 - room.guesses.length;
                    startTurn(room, opponentIdx, true, `⏱️ SÜRE DOLDU! KALAN ${rem} HAK ${room.players[opponentIdx].username}'DE!`);
                } else {
                    resolveRoundAndAdvance(room, false, null, `⏱️ ${timedOutPlayer ? timedOutPlayer.username : 'OYUNCU'} DA SÜREYİ AŞTI! TUR BİTTİ`);
                }
            }
        }, 1000);
        return;
    }

    if (!isSteal) {
        if (room.roundsPlayed >= room.totalRounds) {
            checkMatchEndOrOvertime(room);
            return;
        }

        const len = getNextRoundWordLength(room);

        room.wordLength = len;
        room.secretWord = pickWordForRoom(room, len);
        room.guesses = [];
        room.knownCorrect = new Array(len).fill(null);
        room.knownCorrect[0] = room.secretWord[0];
        room.activePlayerIndex = playerIndex;
        room.isSteal = false;
        room.lockedToOnePlayer = false;
        room.turnTimeLeft = 45;
        room.status = 'PLAYING';
        const prefix = room.isOvertime ? '🔥 UZATMA: ' : '';
        room.bannerMsg = customBanner || `${prefix}${room.players[playerIndex].username} OYNUYOR (${len} HARF)`;
    } else {
        room.activePlayerIndex = playerIndex;
        room.isSteal = true;
        room.turnTimeLeft = 15;
        room.status = 'PLAYING';
        room.bannerMsg = customBanner || `⚡ ÇALMA HAKKI: ${room.players[playerIndex].username}!`;
    }

    broadcastRoomState(room);

    room.timerId = setInterval(() => {
        if (room.status !== 'PLAYING') return;
        room.turnTimeLeft -= 1;
        io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });

        if (room.turnTimeLeft <= 0) {
            clearRoomTimer(room);
            const timedOutPlayer = room.players[room.activePlayerIndex];
            if (timedOutPlayer) {
                recordPlayerStatEvent(timedOutPlayer.username, { wrongCount: 1 }).then(updated => {
                    if (updated && timedOutPlayer.socketId) {
                        io.to(timedOutPlayer.socketId).emit('profile_updated', updated);
                    }
                });
            }
            if (!room.isSteal) {
                const opponentIdx = 1 - room.activePlayerIndex;
                startTurn(room, opponentIdx, true, `⏱️ SÜRE DOLDU! ÇALMA HAKKI: ${room.players[opponentIdx].username}`);
            } else {
                resolveRoundAndAdvance(room, false, null, '⏱️ ÇALMA SÜRESİ DOLDU!');
            }
        }
    }, 1000);
}

function resolveRoundAndAdvance(room, wasSolved, winnerUsername, bannerMsg) {
    clearRoomTimer(room);
    if (!Array.isArray(room.playedWords)) room.playedWords = [];
    if (room.secretWord) {
        room.playedWords.push({
            word: room.secretWord,
            solved: Boolean(wasSolved),
            by: winnerUsername || null
        });
    }
    room.status = 'REVEAL';
    room.bannerMsg = bannerMsg;
    broadcastRoomState(room);

    setTimeout(() => {
        if (!rooms.has(room.roomCode)) return;
        room.roundsPlayed += 1;
        if (room.roundsPlayed >= room.totalRounds) {
            checkMatchEndOrOvertime(room);
        } else {
            const nextNormalPlayerIndex = (room.matchStarterIndex + room.roundsPlayed) % 2;
            startTurn(room, nextNormalPlayerIndex, false);
        }
    }, 3200);
}

function checkMatchEndOrOvertime(room) {
    const p1 = room.players[0];
    const p2 = room.players[1];
    if (p1 && p2 && p1.matchScore === p2.matchScore) {
        room.isOvertime = true;
        const nextNormalPlayerIndex = (room.matchStarterIndex + room.roundsPlayed) % 2;

        if (room.gameMode === 'tournament') {
            const opp = 1 - nextNormalPlayerIndex;
            room.tournamentSchedule.push(
                {
                    stage: 5,
                    stageTitle: '🔥 UZATMA • ORTAK 6 HARF',
                    type: 'shared_decay',
                    wordLength: 6,
                    playerIndex: nextNormalPlayerIndex,
                    basePrize: 3000
                },
                {
                    stage: 5,
                    stageTitle: '🔥 UZATMA • ORTAK 6 HARF',
                    type: 'shared_decay',
                    wordLength: 6,
                    playerIndex: opp,
                    basePrize: 3000
                }
            );
            room.totalRounds += 2;
            startTurn(room, nextNormalPlayerIndex, false, '⚖️ EŞİTLİK BOZMA! 2 ORTAK 6 HARFLİ KELİME BAŞLADI');
            return;
        }

        room.totalRounds += 2;
        const overtimeBanner = room.gameMode === 'shared'
            ? `⚖️ BERABERLİK! 2 KELİMELİK UZATMA BAŞLADI`
            : `⚖️ EŞİTLİK BOZMA UZATMASI! SIRA: ${room.players[nextNormalPlayerIndex].username}`;
        startTurn(room, nextNormalPlayerIndex, false, overtimeBanner);
        return;
    }
    finishMatch(room);
}

async function finishMatch(room) {
    clearRoomTimer(room);
    room.status = 'FINISHED';
    room.rematchRequestedBy = null;

    const p1 = room.players[0];
    const p2 = room.players[1];

    if (p1 && p2) {
        if (p1.matchScore > p2.matchScore) room.winnerUsername = p1.username;
        else if (p2.matchScore > p1.matchScore) room.winnerUsername = p2.username;
        else room.winnerUsername = 'BERABERE';

        for (const p of room.players) {
            const isWinner = room.winnerUsername === p.username;
            const lower = p.username.trim().toLowerCase();
            if (useMongo) {
                const updated = await UserModel.findOneAndUpdate(
                    { usernameLower: lower },
                    {
                        $inc: {
                            wins: isWinner ? 1 : 0,
                            gamesPlayed: 1
                        }
                    },
                    { new: true }
                );
                if (updated && p.socketId) {
                    io.to(p.socketId).emit('profile_updated', formatUserStats(updated));
                }
            } else {
                const user = memoryUsers.get(lower);
                if (user) {
                    if (isWinner) user.wins = (user.wins || 0) + 1;
                    user.gamesPlayed = (user.gamesPlayed || 0) + 1;
                    if (p.socketId) {
                        io.to(p.socketId).emit('profile_updated', formatUserStats(user));
                    }
                }
            }
        }
    }

    room.bannerMsg = room.winnerUsername === 'BERABERE'
        ? '🤝 MAÇ BERABERE BİTTİ!'
        : `🏆 MAÇIN KAZANANI: ${room.winnerUsername}!`;

    broadcastRoomState(room);
}

io.use((socket, next) => {
    try {
        const token = socket.handshake.auth?.token;
        if (!token) return next(new Error('Oturum anahtarı eksik.'));
        const decoded = jwt.verify(token, JWT_SECRET);
        socket.username = decoded.username;
        next();
    } catch (err) {
        next(new Error('Geçersiz oturum.'));
    }
});

io.on('connection', (socket) => {
    const username = socket.username;

    socket.on('create_room', ({ gameMode = 'classic', wordLengthMode = '5', totalRounds = 6 } = {}) => {
        const roomCode = generateRoomCode();
        const validGameMode = ['classic', 'shared', 'tournament'].includes(String(gameMode)) ? String(gameMode) : 'classic';
        const validRounds = validGameMode === 'tournament'
            ? 20
            : ([4, 6, 8].includes(Number(totalRounds)) ? Number(totalRounds) : 6);
        const validMode = ['4', '5', '6', '7', 'mix'].includes(String(wordLengthMode)) ? String(wordLengthMode) : '5';

        const room = {
            roomCode,
            status: 'WAITING',
            gameMode: validGameMode,
            wordLengthMode: validMode,
            initialRounds: validRounds,
            totalRounds: validRounds,
            roundsPlayed: 0,
            matchStarterIndex: 0,
            isOvertime: false,
            rematchRequestedBy: null,
            mixPairLengths: [],
            tournamentSchedule: validGameMode === 'tournament' ? buildTournamentSchedule(0) : null,
            tournament4LetterSolved: [0, 0],
            tournament4LetterBonusAwarded: [false, false],
            wordLength: validGameMode === 'tournament' ? 4 : 5,
            secretWord: '',
            usedWords: new Set(),
            playedWords: [],
            activePlayerIndex: 0,
            isSteal: false,
            lockedToOnePlayer: false,
            turnTimeLeft: validGameMode === 'shared' ? 15 : 45,
            timerId: null,
            guesses: [],
            knownCorrect: [],
            bannerMsg: 'Rakip bekleniyor...',
            players: [
                {
                    socketId: socket.id,
                    username,
                    matchScore: 0,
                    connected: true
                }
            ]
        };

        rooms.set(roomCode, room);
        socket.join(roomCode);
        socket.currentRoomCode = roomCode;
        socket.emit('room_joined', { roomCode });
        broadcastRoomState(room);
    });

    socket.on('join_room', ({ roomCode } = {}) => {
        const cleanCode = String(roomCode || '').trim();
        const room = rooms.get(cleanCode);

        if (!room) {
            socket.emit('room_error', 'Bu koda sahip aktif bir oda bulunamadı.');
            return;
        }
        if (room.players.length >= 2) {
            socket.emit('room_error', 'Bu oda zaten dolu (2/2 oyuncu).');
            return;
        }
        if (room.players.some(p => p.username.toLowerCase() === username.toLowerCase())) {
            socket.emit('room_error', 'Kendi kurduğun odaya ikinci kez katılamazsın.');
            return;
        }

        room.players.push({
            socketId: socket.id,
            username,
            matchScore: 0,
            connected: true
        });

        socket.join(cleanCode);
        socket.currentRoomCode = cleanCode;
        socket.emit('room_joined', { roomCode: cleanCode });

        startTurn(room, 0, false);
    });

    socket.on('submit_guess', async ({ roomCode, guess } = {}) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'PLAYING') return;

        const currentPlayer = room.players[room.activePlayerIndex];
        if (!currentPlayer || currentPlayer.socketId !== socket.id) return;

        const word = toTurkishUpper(guess);
        const len = room.wordLength;
        if (word.length !== len) return;

        // İlk harf zorunluluğu ve aynı tahminin 2. kez girilmesini engelleme
        if (word[0] !== room.secretWord[0]) {
            socket.emit('duplicate_guess_warning', `Kelime "${room.secretWord[0]}" harfi ile başlamalı!`);
            return;
        }
        if (room.guesses.some(g => g.word === word)) {
            socket.emit('duplicate_guess_warning', `"${word}" kelimesi zaten denendi, farklı bir kelime yaz!`);
            return;
        }

        // Sözlük dışı kelime kontrolü: Single player gibi hak yakmadan uyarı ver
        if (!VALID_DICTIONARY[len].has(word)) {
            socket.emit('duplicate_guess_warning', `🚫 "${word}" SÖZLÜKTE YOK! Geçerli bir kelime yaz.`);
            return;
        }

        if (room.gameMode === 'tournament') {
            const step = room.tournamentSchedule[room.roundsPlayed];

            if (step.type === 'solo_no_steal') {
                if (!VALID_DICTIONARY[len].has(word)) {
                    room.guesses.push({
                        word,
                        statuses: new Array(len).fill('invalid'),
                        by: currentPlayer.username
                    });
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(room, false, null, '🚫 SÖZLÜK DIŞI! HAK GİTTİ, YENİ KELİME GELİYOR');
                    return;
                }

                const statuses = evaluateGuess(word, room.secretWord);
                statuses.forEach((st, idx) => {
                    if (st === 'correct') room.knownCorrect[idx] = word[idx];
                });

                room.guesses.push({ word, statuses, by: currentPlayer.username });

                if (statuses.every(s => s === 'correct')) {
                    let totalEarned = step.basePrize;
                    let bonusText = '';

                    if (step.stage === 1 && step.wordLength === 4) {
                        const pIdx = room.activePlayerIndex;
                        room.tournament4LetterSolved[pIdx] = (room.tournament4LetterSolved[pIdx] || 0) + 1;
                        if (room.tournament4LetterSolved[pIdx] >= 3 && !room.tournament4LetterBonusAwarded[pIdx]) {
                            room.tournament4LetterBonusAwarded[pIdx] = true;
                            totalEarned += 1000;
                            bonusText = ' + 3x 4 HARF ÖDÜLÜ (+1.000 ₺)';
                        }
                    }

                    currentPlayer.matchScore += totalEarned;
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { solvedLen: len });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(
                        room,
                        true,
                        currentPlayer.username,
                        `🎉 ${currentPlayer.username} BİLDİ! (+${totalEarned.toLocaleString('tr-TR')} ₺${bonusText})`
                    );
                    return;
                }

                if (room.guesses.length >= 5) {
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(room, false, null, '❌ 5 HAK DOLDU! ÇALMA YOK, YENİ KELİME GELİYOR');
                } else {
                    broadcastRoomState(room);
                }
                return;
            }

            if (step.type === 'solo_steal') {
                if (!VALID_DICTIONARY[len].has(word)) {
                    room.guesses.push({
                        word,
                        statuses: new Array(len).fill('invalid'),
                        by: currentPlayer.username
                    });
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    if (!room.isSteal) {
                        const opponentIdx = 1 - room.activePlayerIndex;
                        startTurn(room, opponentIdx, true, `🚫 SÖZLÜK DIŞI! ÇALMA HAKKI (2.000 ₺): ${room.players[opponentIdx].username}`);
                    } else {
                        resolveRoundAndAdvance(room, false, null, '🚫 SÖZLÜK DIŞI KELİME! KİMSE BİLEMEDİ');
                    }
                    return;
                }

                const statuses = evaluateGuess(word, room.secretWord);
                statuses.forEach((st, idx) => {
                    if (st === 'correct') room.knownCorrect[idx] = word[idx];
                });

                room.guesses.push({ word, statuses, by: currentPlayer.username });

                if (statuses.every(s => s === 'correct')) {
                    const isFirstAttempt = room.guesses.length === 1;
                    const oneShotBonus = (!room.isSteal && step.stage === 2 && len === 5 && isFirstAttempt) ? 1000 : 0;
                    const totalEarned = step.basePrize + oneShotBonus;

                    currentPlayer.matchScore += totalEarned;
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { solvedLen: len });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    const winLabel = room.isSteal
                        ? `⚡ ${currentPlayer.username} KELİMEYİ ÇALDI! (+${totalEarned.toLocaleString('tr-TR')} ₺)`
                        : oneShotBonus > 0
                            ? `🎯 ${currentPlayer.username} TEKTE BİLDİ! (+${totalEarned.toLocaleString('tr-TR')} ₺ • +1.000 ₺ TEKTE ÖDÜLÜ)`
                            : `🎉 ${currentPlayer.username} BİLDİ! (+${totalEarned.toLocaleString('tr-TR')} ₺)`;
                    resolveRoundAndAdvance(room, true, currentPlayer.username, winLabel);
                    return;
                }

                if (!room.isSteal) {
                    if (room.guesses.length >= 5) {
                        const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                        if (updatedStats) socket.emit('profile_updated', updatedStats);

                        const opponentIdx = 1 - room.activePlayerIndex;
                        startTurn(room, opponentIdx, true, `⚡ 5 HAK DOLDU! ÇALMA HAKKI (2.000 ₺): ${room.players[opponentIdx].username}`);
                    } else {
                        broadcastRoomState(room);
                    }
                } else {
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(room, false, null, '❌ ÇALMA TAHMİNİ YANLIŞ! TUR BİTTİ');
                }
                return;
            }

            if (step.type === 'shared_decay') {
                if (!VALID_DICTIONARY[len].has(word)) {
                    room.guesses.push({
                        word,
                        statuses: new Array(len).fill('invalid'),
                        by: currentPlayer.username
                    });

                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    if (room.guesses.length >= 5) {
                        resolveRoundAndAdvance(room, false, null, '🚫 SÖZLÜK DIŞI! 5 HAK BİTTİ, KİMSE BİLEMEDİ');
                    } else if (!room.lockedToOnePlayer) {
                        room.lockedToOnePlayer = true;
                        const opponentIdx = 1 - room.activePlayerIndex;
                        const rem = 5 - room.guesses.length;
                        startTurn(room, opponentIdx, true, `🚫 SÖZLÜK DIŞI! KALAN ${rem} HAK ${room.players[opponentIdx].username}'DE!`);
                    } else {
                        resolveRoundAndAdvance(room, false, null, `🚫 ${currentPlayer.username} DE SÖZLÜK DIŞI YAZDI! TUR BİTTİ`);
                    }
                    return;
                }

                const currentAttemptPrize = Math.max(1000, 3000 - (room.guesses.length * 500));
                const statuses = evaluateGuess(word, room.secretWord);
                statuses.forEach((st, idx) => {
                    if (st === 'correct') room.knownCorrect[idx] = word[idx];
                });

                room.guesses.push({ word, statuses, by: currentPlayer.username });

                if (statuses.every(s => s === 'correct')) {
                    currentPlayer.matchScore += currentAttemptPrize;
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { solvedLen: len });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(
                        room,
                        true,
                        currentPlayer.username,
                        `🎉 ${currentPlayer.username} BİLDİ! (+${currentAttemptPrize.toLocaleString('tr-TR')} ₺)`
                    );
                    return;
                }

                if (room.guesses.length >= 5) {
                    const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                    if (updatedStats) socket.emit('profile_updated', updatedStats);

                    resolveRoundAndAdvance(room, false, null, '❌ 5 DENEME DOLDU! KİMSE BİLEMEDİ');
                    return;
                }

                const nextPlayerIdx = room.lockedToOnePlayer ? room.activePlayerIndex : (1 - room.activePlayerIndex);
                const nextAttempt = room.guesses.length + 1;
                const nextPrize = Math.max(1000, 3000 - (room.guesses.length * 500));
                const customMsg = room.lockedToOnePlayer
                    ? `🔒 KALAN HAK (${nextAttempt}/5 • ${nextPrize.toLocaleString('tr-TR')} ₺) — ${room.players[nextPlayerIdx].username}`
                    : `🔄 ${nextAttempt}. DENEME (${nextPrize.toLocaleString('tr-TR')} ₺): ${room.players[nextPlayerIdx].username}`;
                startTurn(room, nextPlayerIdx, true, customMsg);
                return;
            }
        }

        if (room.gameMode === 'shared') {
            if (!VALID_DICTIONARY[len].has(word)) {
                room.guesses.push({
                    word,
                    statuses: new Array(len).fill('invalid'),
                    by: currentPlayer.username
                });

                const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                if (updatedStats) socket.emit('profile_updated', updatedStats);

                if (room.guesses.length >= 5) {
                    resolveRoundAndAdvance(room, false, null, '🚫 SÖZLÜK DIŞI! 5 HAK BİTTİ, KİMSE BİLEMEDİ');
                } else if (!room.lockedToOnePlayer) {
                    room.lockedToOnePlayer = true;
                    const opponentIdx = 1 - room.activePlayerIndex;
                    const rem = 5 - room.guesses.length;
                    startTurn(room, opponentIdx, true, `🚫 SÖZLÜK DIŞI! KALAN ${rem} HAK ${room.players[opponentIdx].username}'DE!`);
                } else {
                    resolveRoundAndAdvance(room, false, null, `🚫 ${currentPlayer.username} DE SÖZLÜK DIŞI YAZDI! TUR BİTTİ`);
                }
                return;
            }

            const statuses = evaluateGuess(word, room.secretWord);
            statuses.forEach((st, idx) => {
                if (st === 'correct') {
                    room.knownCorrect[idx] = word[idx];
                }
            });

            room.guesses.push({
                word,
                statuses,
                by: currentPlayer.username
            });

            const isSolved = statuses.every(s => s === 'correct');
            const prize = STEP_PRIZES[len] || 1000;

            if (isSolved) {
                currentPlayer.matchScore += prize;
                const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { solvedLen: len });
                if (updatedStats) socket.emit('profile_updated', updatedStats);

                resolveRoundAndAdvance(
                    room,
                    true,
                    currentPlayer.username,
                    `🎉 ${currentPlayer.username} KELİMEYİ BİLDİ! (+${prize.toLocaleString('tr-TR')} Puan)`
                );
                return;
            }

            if (room.guesses.length >= 5) {
                const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                if (updatedStats) socket.emit('profile_updated', updatedStats);

                resolveRoundAndAdvance(room, false, null, '❌ 5 TAHMİN DOLDU! KİMSE BİLEMEDİ');
                return;
            }

            const nextPlayerIdx = room.lockedToOnePlayer ? room.activePlayerIndex : (1 - room.activePlayerIndex);
            const nextAttempt = room.guesses.length + 1;
            const customMsg = room.lockedToOnePlayer
                ? `🔒 KALAN HAK (${nextAttempt}/5) • ${room.players[nextPlayerIdx].username} (15 SN)`
                : `🔄 ${nextAttempt}. TAHMİN SIRASI: ${room.players[nextPlayerIdx].username} (15 SN)`;
            startTurn(room, nextPlayerIdx, true, customMsg);
            return;
        }

        if (!VALID_DICTIONARY[len].has(word)) {
            room.guesses.push({
                word,
                statuses: new Array(len).fill('invalid'),
                by: currentPlayer.username
            });

            const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
            if (updatedStats) socket.emit('profile_updated', updatedStats);

            if (!room.isSteal) {
                const opponentIdx = 1 - room.activePlayerIndex;
                startTurn(room, opponentIdx, true, `🚫 SÖZLÜK DIŞI! ÇALMA HAKKI: ${room.players[opponentIdx].username}`);
            } else {
                resolveRoundAndAdvance(room, false, null, '🚫 SÖZLÜK DIŞI KELİME! KİMSE BİLEMEDİ');
            }
            return;
        }

        const statuses = evaluateGuess(word, room.secretWord);
        statuses.forEach((st, idx) => {
            if (st === 'correct') {
                room.knownCorrect[idx] = word[idx];
            }
        });

        room.guesses.push({
            word,
            statuses,
            by: currentPlayer.username
        });

        const isSolved = statuses.every(s => s === 'correct');
        const prize = STEP_PRIZES[len] || 1000;

        if (isSolved) {
            currentPlayer.matchScore += prize;
            const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { solvedLen: len });
            if (updatedStats) socket.emit('profile_updated', updatedStats);

            const winLabel = room.isSteal
                ? `⚡ ${currentPlayer.username} KELİMEYİ ÇALDI! (+${prize.toLocaleString('tr-TR')} ₺)`
                : `🎉 ${currentPlayer.username} KELİMEYİ BİLDİ! (+${prize.toLocaleString('tr-TR')} ₺)`;
            resolveRoundAndAdvance(room, true, currentPlayer.username, winLabel);
            return;
        }

        if (!room.isSteal) {
            if (room.guesses.length >= 5) {
                const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
                if (updatedStats) socket.emit('profile_updated', updatedStats);

                const opponentIdx = 1 - room.activePlayerIndex;
                startTurn(room, opponentIdx, true, `⚡ 5 HAK DOLDU! ÇALMA HAKKI: ${room.players[opponentIdx].username}`);
            } else {
                broadcastRoomState(room);
            }
        } else {
            const updatedStats = await recordPlayerStatEvent(currentPlayer.username, { wrongCount: 1 });
            if (updatedStats) socket.emit('profile_updated', updatedStats);

            resolveRoundAndAdvance(room, false, null, '❌ ÇALMA TAHMİNİ YANLIŞ! TUR BİTTİ');
        }
    });

    socket.on('request_rematch', ({ roomCode, settings } = {}) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.players.length < 2 || room.status !== 'FINISHED') return;

        const parseRematchSettings = (s) => {
            if (!s) return null;
            const gameMode = ['classic', 'shared', 'tournament'].includes(String(s.gameMode)) ? String(s.gameMode) : room.gameMode;
            const wordLengthMode = ['4', '5', '6', '7', 'mix'].includes(String(s.wordLengthMode)) ? String(s.wordLengthMode) : room.wordLengthMode;
            const totalRounds = gameMode === 'tournament' ? 20 : ([4, 6, 8].includes(Number(s.totalRounds)) ? Number(s.totalRounds) : (room.initialRounds || 6));
            return { gameMode, wordLengthMode, totalRounds };
        };

        const applyRematchSettings = (s) => {
            if (!s) return;
            room.gameMode = s.gameMode;
            room.wordLengthMode = s.wordLengthMode;
            room.initialRounds = s.totalRounds;
        };

        if (room.rematchRequestedBy && room.rematchRequestedBy !== username) {
            applyRematchSettings(room.rematchSettings || parseRematchSettings(settings));
            room.matchStarterIndex = 1 - (room.matchStarterIndex || 0);
            room.roundsPlayed = 0;
            if (room.gameMode === 'tournament') {
                room.tournamentSchedule = buildTournamentSchedule(room.matchStarterIndex);
                room.totalRounds = 20;
            } else {
                room.totalRounds = room.initialRounds || 6;
            }
            room.tournament4LetterSolved = [0, 0];
            room.tournament4LetterBonusAwarded = [false, false];
            room.isOvertime = false;
            room.rematchRequestedBy = null;
            room.rematchSettings = null;
            room.mixPairLengths = [];
            room.winnerUsername = null;
            room.playedWords = [];
            room.players.forEach(p => { p.matchScore = 0; });
            const starter = room.matchStarterIndex;
            startTurn(room, starter, false, `🔄 RÖVANŞ BAŞLADI! SIRA: ${room.players[starter].username}`);
            return;
        }

        room.rematchRequestedBy = username;
        room.rematchSettings = parseRematchSettings(settings);
        broadcastRoomState(room);
    });

    socket.on('respond_rematch', ({ roomCode, accept } = {}) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.players.length < 2 || room.status !== 'FINISHED') return;

        if (accept) {
            if (room.rematchSettings) {
                room.gameMode = room.rematchSettings.gameMode;
                room.wordLengthMode = room.rematchSettings.wordLengthMode;
                room.initialRounds = room.rematchSettings.totalRounds;
            }
            room.matchStarterIndex = 1 - (room.matchStarterIndex || 0);
            room.roundsPlayed = 0;
            if (room.gameMode === 'tournament') {
                room.tournamentSchedule = buildTournamentSchedule(room.matchStarterIndex);
                room.totalRounds = 20;
            } else {
                room.totalRounds = room.initialRounds || 6;
            }
            room.tournament4LetterSolved = [0, 0];
            room.tournament4LetterBonusAwarded = [false, false];
            room.isOvertime = false;
            room.rematchRequestedBy = null;
            room.rematchSettings = null;
            room.mixPairLengths = [];
            room.winnerUsername = null;
            room.playedWords = [];
            room.players.forEach(p => { p.matchScore = 0; });
            const starter = room.matchStarterIndex;
            startTurn(room, starter, false, `🔄 RÖVANŞ KABUL EDİLDİ! SIRA: ${room.players[starter].username}`);
        } else {
            room.rematchRequestedBy = null;
            room.rematchSettings = null;
            io.to(room.roomCode).emit('rematch_declined', `${username} rövanş teklifini reddetti.`);
            broadcastRoomState(room);
        }
    });

    socket.on('record_solo_event', async ({ solvedLen = 0, wrongCount = 0 } = {}) => {
        const cleanLen = [4, 5, 6, 7].includes(Number(solvedLen)) ? Number(solvedLen) : 0;
        const cleanWrong = Number(wrongCount) > 0 ? Math.min(Number(wrongCount), 10) : 0;
        const updated = await recordPlayerStatEvent(username, { solvedLen: cleanLen, wrongCount: cleanWrong });
        if (updated) {
            socket.emit('profile_updated', updated);
        }
    });

    function handleDisconnectOrLeave() {
        const code = socket.currentRoomCode;
        if (!code) return;
        const room = rooms.get(code);
        if (!room) return;

        clearRoomTimer(room);
        io.to(code).emit('opponent_left', `${username} odadan ayrıldı.`);
        rooms.delete(code);
        socket.currentRoomCode = null;
    }

    socket.on('leave_room', handleDisconnectOrLeave);
    socket.on('disconnect', handleDisconnectOrLeave);
});

initDatabase().then(() => {
    server.listen(PORT, () => {
        console.log(`🚀 Kelime Kapışması Sunucusu http://localhost:${PORT} adresinde çalışıyor!`);
        loadExtendedDictionary();
    });
});