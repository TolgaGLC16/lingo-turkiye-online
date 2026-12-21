const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const mongoose = require('mongoose');
let bcrypt = null;
try {
    bcrypt = require('bcryptjs');
} catch (e) {
    try {
        bcrypt = require('bcrypt');
    } catch (e2) {}
}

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

const PORT = process.env.PORT || 10000;
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || '';
const JWT_SECRET = process.env.JWT_SECRET || 'kelime-kapismasi-gizli-anahtar-2026';

// ============================================================================
// VERİTABANI (MONGODB) + YEREL YEDEK (users.json) VE AUTH YARDIMCILARI
// ============================================================================
let mongoConnected = false;
const USERS_FILE = path.join(__dirname, 'users.json');
const memoryUsers = new Map();

function loadMemoryUsersFromFile() {
    try {
        if (fs.existsSync(USERS_FILE)) {
            const raw = fs.readFileSync(USERS_FILE, 'utf8');
            const parsed = JSON.parse(raw || '[]');
            if (Array.isArray(parsed)) {
                parsed.forEach(u => {
                    if (u && u.username) {
                        memoryUsers.set(String(u.username).trim().toLowerCase(), u);
                    }
                });
            }
        }
    } catch (err) {
        console.error('⚠️ users.json okunamadı:', err.message);
    }
}

function persistMemoryUsersToFile() {
    try {
        const list = Array.from(memoryUsers.values());
        fs.writeFileSync(USERS_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch (err) {
        console.error('⚠️ users.json yazılamadı:', err.message);
    }
}

loadMemoryUsersFromFile();

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true, trim: true },
    usernameLower: { type: String, trim: true },
    passwordHash: { type: String, required: true },
    totalScore: { type: Number, default: 0 },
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
    solvedEvents: {
        type: [{ at: Date, len: Number }],
        default: []
    },
    rushScores: {
        type: [{ at: Date, len: Number, score: Number }],
        default: []
    }
}, { timestamps: true });

const UserModel = mongoose.models.User || mongoose.model('User', userSchema);

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    const rawPass = String(password);
    if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
        if (bcrypt && typeof bcrypt.compareSync === 'function') {
            try {
                return bcrypt.compareSync(rawPass, storedHash);
            } catch (e) {
                return false;
            }
        }
        return false;
    }
    if (storedHash.includes(':')) {
        const [salt, keyHex] = storedHash.split(':');
        if (!salt || !keyHex) return false;
        try {
            const derivedBuf = crypto.scryptSync(rawPass, salt, 64);
            const keyBuf = Buffer.from(keyHex, 'hex');
            if (derivedBuf.length === keyBuf.length && crypto.timingSafeEqual(derivedBuf, keyBuf)) {
                return true;
            }
        } catch (e) {}
    }
    const sha = crypto.createHash('sha256').update(rawPass).digest('hex');
    if (sha === storedHash) return true;
    const md5 = crypto.createHash('md5').update(rawPass).digest('hex');
    if (md5 === storedHash) return true;
    return rawPass === storedHash;
}

function createToken(username) {
    const payload = Buffer.from(JSON.stringify({
        username,
        iat: Date.now()
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

function verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
    if (sig !== expectedSig) return null;
    try {
        return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch (e) {
        return null;
    }
}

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

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
        "YAZI", "YENİ", "YUVA", "ZEKA", "AĞIZ", "AKAR", "ALAN", "ALIM", "ALIN", "AMAÇ",
        "ANIT", "ARPA", "ASIR", "ATIK", "AYAR", "AYIP", "AYNI", "AZİM", "BANA", "BANT",
        "BOĞA", "BORÇ", "BURÇ", "CİLT", "CİNS", "CİVA", "CUMA", "ÇABA", "ÇAKI", "ÇALI",
        "ÇAPA", "ÇARE", "ÇEKİ", "ÇENE", "ÇİNİ", "ÇİVİ", "DAHA", "DAİM", "DAMA", "DANA",
        "DARI", "DAVA", "DAYI", "DEFA", "DELİ", "DEPO", "DERİ", "DİZİ", "DOĞU", "DOKU",
        "DOLU", "DURU", "DUYU", "EBAT", "ECEL", "EDAT", "EĞİM", "EĞRİ", "EKİM", "EKİN",
        "EKİP", "ELÇİ", "ELEK", "ELİT", "EMİN", "EMİR", "ERİK", "ESER", "ESİN", "ESİR",
        "EŞİK", "EŞİT", "EŞYA", "ETAP", "ETEK", "ETİK", "ETKİ", "EVLİ", "EZGİ", "FAİZ",
        "FARK", "FİDE", "FİLE", "FİLO", "FİRE", "FOTO", "FÜZE", "GAGA", "GERİ", "GEZİ",
        "GIDA", "GİBİ", "GOLF", "GÖRE", "HACI", "HADİ", "HAİN", "HALA", "HALK", "HANE",
        "HANİ", "HARF", "HATA", "HECE", "HİLE", "HOCA", "ILIK", "IRAK", "ISIL", "ISKA",
        "İADE", "İBRE", "İCAT", "İÇİN", "İÇKİ", "İDAM", "İDEA", "İFŞA", "İĞNE", "İKİZ",
        "İKNA", "İLAN", "İLÇE", "İLGİ", "İLİK", "İLİM", "İLKE", "İMAJ", "İMAL", "İMAN",
        "İMAR", "İMHA", "İNAT", "İNEK", "İNİŞ", "İRİS", "İSİM", "İŞÇİ", "İŞİT", "İŞTE",
        "İZAH", "İZİN", "JANT", "JÖLE", "JUDO", "KAFA", "KAFE", "KAMA", "KAMU", "KARE",
        "KARI", "KATI", "KAYA", "KAZA", "KEÇE", "KEÇİ", "KEFE", "KERE", "KESE", "KISA",
        "KIYI", "KİLO", "KİMİ", "KİŞİ", "KOCA", "KOLA", "KOLİ", "KOMA", "KONİ", "KONU",
        "KORO", "KORU", "KOŞU", "KOTA", "KOYU", "KOZA", "KÖLE", "KÖŞE", "KREM", "KREŞ",
        "KRİZ", "KROM", "KUĞU", "KUPA", "KURA", "KURT", "KURU", "KÜFE", "KÜME", "KÜPE",
        "LAMA", "LAPA", "LEKE", "LİFT", "LİNK", "LİSE", "LOGO", "LÜKS",
        "MAAŞ", "MAÇA", "MALİ", "MAMA", "MANA", "MARŞ", "MART", "MAŞA", "MAYA", "MAYO",
        "MENÜ", "MERA", "MERT", "MEŞE", "META", "MEZE", "MİNE", "MİNİ", "MOLA", "NEŞE",
        "NİCE", "NİDA", "NİNE", "NORM", "OBEZ", "OBJE", "OBUR", "ODAK", "OĞUL", "OKEY",
        "OKUR", "OLGU", "OLUK", "OLUR", "OMUZ", "ONAY", "ONCA", "ORAN", "ORTA", "ORUÇ",
        "OTUZ", "OVAL", "OYMA", "OYSA", "ÖBEK", "ÖBÜR", "ÖDÜN", "ÖĞLE", "ÖĞÜN", "ÖĞÜT",
        "ÖKÜZ", "ÖLÇÜ", "ÖLÜM", "ÖNCE", "ÖRGÜ", "ÖRTÜ", "ÖVGÜ", "ÖZET", "ÖZGÜ", "ÖZÜR",
        "PAÇA", "PALA", "PANO", "PAŞA", "PEÇE", "PEKİ", "PENS", "PİKE", "PİPO", "PİRE",
        "PİST", "PLAK", "POLO", "POSA", "POST", "PRES", "PRİM", "PRİZ", "PUSU", "RAKI",
        "RAST", "REİS", "REJİ", "RİCA", "RİSK", "ROKA", "RULO", "SAHA", "SAHİ", "SALI",
        "SALT", "SAPA", "SARF", "SARP", "SEDA", "SEFA", "SELE", "SEMA", "SEMT", "SENE",
        "SERA", "SERİ", "SERT", "SEVK", "SIKI", "SILA", "SİLO", "SİMA", "SİTE", "SKOR",
        "SOFA", "SOLO", "SOPA", "STİL", "STOK", "SUAL", "SULH", "SULU", "SUNİ", "SUNU",
        "SURE", "SÜRE", "SÜRÜ", "ŞAİR", "ŞART", "ŞAŞI", "ŞATO", "ŞEMA", "ŞİFA", "ŞİVE",
        "ŞUBE", "ŞUUR", "TABU", "TAHT", "TAKI", "TANE", "TANI", "TANK", "TARZ", "TASA",
        "TAVA", "TAYT", "TEKE", "TELA", "TEMA", "TEPE", "TERE", "TERK", "TERS", "TEST",
        "TIPA", "TİFO", "TOKA", "TÖRE", "TURP", "UCUZ", "UÇAR", "UÇUK", "UÇUŞ", "UFAK",
        "UFUK", "UĞUR", "ULAK", "ULUS", "ULVİ", "UMRE", "UNCU", "USLU", "USUL", "UYAN",
        "UYAR", "UYDU", "UYKU", "UYUM", "UZAK", "UZUN", "ÜCRA", "ÜLKÜ", "ÜMİT", "ÜNLÜ",
        "ÜVEY", "VAAT", "VAKA", "VALE", "VALİ", "VANA", "VEBA", "VEDA", "VEFA", "VELİ",
        "VERİ", "VETO", "VEYA", "VİDA", "VİZE", "YAKA", "YALI", "YAMA", "YARA", "YASA",
        "YAYA", "YEDİ", "YEİS", "YİNE", "YÖRE", "YURT", "YÜCE", "ZAMK", "ZARF", "ZEKİ",
        "ZEVK", "ZİRA", "ZONA", "ABLA", "AÇMA", "ADAY", "AFİŞ", "AĞDA", "AĞIR", "AKİS",
        "AKLİ", "AKOR", "AKUT", "ALET", "ALGI", "ALMA", "ALTİ", "AMCA", "AMİR", "AMMA",
        "ANCA", "ANMA", "ARAZ", "ARGO", "ARIZ", "ARMA", "ARTI", "ARZU", "ASİL", "ASKI",
        "ASLA", "ASLI", "ASMA", "AŞÇI", "AŞIK", "AŞİR", "ATEL", "ATMA", "AVCI", "AVLU",
        "AYAZ", "AYET", "AYİN", "AYRI", "AYVA", "AZAP", "AZOT", "BACA", "BAĞI", "BAHT",
        "BAKİ", "BALE", "BANI", "BARİ", "BASI", "BAYİ", "BAZA", "BAZI", "BEBE", "BELİ",
        "BERİ", "BESİ", "BETA", "BEZE", "BİLE", "BİNE", "BİRİ", "BLOK", "BLUZ", "BOCA",
        "BOLU", "BONE", "BORU", "BOZA", "BÖLÜ", "BRİÇ", "BROŞ", "BUĞU", "BUJİ", "BURA",
        "BURU", "BUSE", "BÜFE", "BÜRO", "BÜST", "BÜYÜ", "CADI", "CAKA", "CAMI", "CANİ",
        "CARİ", "CEBİ", "CEFA", "CELP", "CENK", "CERİ", "CEVİ", "CİLO", "CİRO", "COŞU",
        "CÜCE", "CÜZİ", "ÇAĞA", "ÇALİ", "ÇAMA", "ÇARK", "ÇAYI", "ÇEÇE", "ÇERİ", "ÇETE",
        "ÇIĞA", "ÇIKI", "ÇIRA", "ÇITA", "ÇİFT", "ÇİPO", "ÇİTİ", "ÇİZİ", "ÇOĞU", "ÇUHA",
        "ÇUKA"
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
        "RÜTBE", "DARBE", "DİREN", "BELLİ", "ACELE", "ACILI", "ADALE", "ADETA", "AFYON", "AHŞAP",
        "AKICI", "AKREP", "AKTİF", "ALARM", "ALBAY", "ALBÜM", "ALEVİ", "AMBAR", "ANCAK", "ANKET",
        "ANLAM", "ANTEN", "ARACI", "ARAZİ", "ARIZA", "AROMA", "ARSIZ", "ARTIK", "ARTIŞ", "ASABİ",
        "ASİST", "ASTAR", "AŞAĞI", "AŞAMA", "AŞIRI", "ATLET", "ATLAS", "AVANS", "AVARE", "AVİZE",
        "AYDIN", "AYGIT", "AYLAK", "AYLIK", "AYVAZ", "AZERİ", "AZGIN", "AZİZE", "BACAK", "BAĞCI",
        "BAĞIL", "BAĞIM", "BAĞIR", "BAĞIT", "BAĞLI", "BAHİR", "BAHİS", "BAKAN", "BAKIR", "BAKIŞ",
        "BAKLA", "BAKMA", "BALAT", "BALCI", "BALDO", "BALOZ", "BALTA", "BALYA", "BAMBU", "BAMYA",
        "BANAL", "BANDO", "BARAJ", "BARAK", "BARAN", "BARET", "BARİT", "BARİZ", "BARUT", "BASAK",
        "BASAR", "BASIK", "BASİL", "BASIM", "BASIN", "BASİT", "BASKI", "BASMA", "BAŞAK", "BAŞKA",
        "BAŞLI", "BAŞTA", "BATAK", "BATAR", "BATIK", "BATIL", "BATIN", "BATIŞ", "BATİK", "BATMA",
        "BAVUL", "BAYAN", "BAYAT", "BAYIR", "BAYMA", "BAZAL", "BAZEN", "BAZİK", "BAZİT", "BEDEL",
        "BEDEN", "BELDE", "BELEK", "BELGE", "BELKİ", "BELLE", "BENDE", "BENEK",
        "BENİZ", "BETON", "BIÇAK", "BIYIK", "BİÇİM", "BİDON", "BİRİM", "BİTİŞ", "BOĞAZ",
        "BORSA", "BOYUT", "BOZUK", "BÖLGE", "BÖLÜM", "BRANŞ", "BUHAR", "BUKET", "BURUN", "BÜTÇE",
        "BÜTÜN", "BÜYÜK", "CİHAZ", "CİĞER", "CİMRİ", "CÜMLE", "ÇABUK", "ÇADIR", "ÇAĞRI", "ÇAKAL",
        "ÇAKIL", "ÇALGI", "ÇAMUR", "ÇANAK", "ÇATAL", "ÇAYCI", "ÇEKİÇ", "ÇEREZ", "ÇEŞİT", "ÇIKIŞ",
        "ÇINAR", "ÇIRAK", "ÇİZGİ", "ÇİZİM", "ÇÖREK", "ÇÖZÜM", "ÇUKUR", "ÇÜRÜK", "DAİRE", "DAMAR",
        "DAMAT", "DAVUL", "DEĞER", "DEKOR", "DELİK", "DEMET", "DENEY", "DENGE", "DERİN", "DESTE",
        "DETAY", "DEVAM", "DEVRE", "DİKİŞ", "DİLİM", "DİREK", "DİYET", "DOĞAL", "DOĞUM", "DOLMA",
        "DOSYA", "DÖNEM", "DÖVİZ", "DURAK", "DURUM", "DÜDÜK", "DÜĞME", "DÜMEN", "DÜRÜM", "DÜZEY",
        "EGZOZ", "EKSEN", "EKSİK", "EMLAK", "EMZİK", "ENDER", "ENGEL", "ERDEM", "ERZAK", "ESNAF",
        "ESNEK", "EŞARP", "EVLAT", "EVRAK", "EVREN", "EZBER", "FAYDA", "FAZLA", "FERAH", "FIKRA",
        "FIRÇA", "FİZİK", "FULAR", "GARİP", "GAZOZ", "GELİN", "GELİR", "GENEL", "GENİŞ", "GİDER",
        "GİRİŞ", "GİZEM", "GİZLİ", "GÖBEK", "GÖĞÜS", "GÖREV", "GÖVDE", "GURUR", "GÜÇLÜ", "GÜMÜŞ",
        "GÜREŞ", "HAFİF", "HAKEM", "HALAT", "HAMAM", "HAMLE", "HANIM", "HAPİS", "HASAT", "HAVLU",
        "HAYIR", "HAZIR", "HEKİM", "HEMEN", "HESAP", "HIZLI", "HİLAL", "HİSSE", "HOŞAF", "HUZUR",
        "HÜCRE", "HÜZÜN", "ISLIK", "İDARE", "İDDİA", "İDEAL", "İFADE", "İFTAR", "İHALE", "İKLİM",
        "İLERİ", "İLHAM", "İMKAN", "İNCİR", "İPLİK", "İPTAL", "İPUCU", "İRMİK", "İSRAF", "İSTEK",
        "İŞLEM", "İTİNA", "JOKER", "KABİN", "KABLO", "KABUK", "KABUL", "KAÇAK", "KADEH", "KADER",
        "KADRO", "KAFES", "KAKAO", "KALIP", "KALIN", "KAMÇI", "KANAL", "KANCA", "KANIT", "KANUN",
        "KAPAK", "KARGO", "KARIN", "KARMA", "KARNE", "KARŞI", "KASET", "KASIM", "KASKO", "KAŞAR",
        "KAVAK", "KAVGA", "KAYAK", "KAYIP", "KAYIT", "KAZAK", "KAZAN", "KAZIK", "KEDER", "KEFİR",
        "KEKİK", "KEMİK", "KENAR", "KENDİ", "KEPÇE", "KEPEK", "KESİN", "KEŞİF", "KEŞKE", "KETEN",
        "KEYİF", "KILIF", "KILIÇ", "KIRIK", "KISIR", "KIYMA", "KIZAK", "KIZIL", "KİBAR", "KİLİM",
        "KİLİT", "KİMYA", "KİREÇ", "KİRPİ", "KLİMA", "KOLAJ", "KOLAY", "KOLON", "KOLYE", "KOMİK",
        "KONAK", "KONUK", "KONUM", "KONUT", "KOPYA", "KORNA", "KÖMÜR", "KÖPÜK", "KÖYLÜ", "KREDİ",
        "KREMA", "KUKLA", "KULÜP", "KUMRU", "KUPON", "KURGU", "KURUM", "KURUŞ", "KUSUR", "KUŞAK",
        "KUTUP", "KUZEN", "KÜLAH", "KÜMES", "KÜREK", "KÜTÜK", "LAZER", "LAZIM", "LEĞEN", "LEVHA",
        "LİDER", "LİMİT", "LİSTE", "LİTRE", "LODOS", "LOKMA", "MACUN", "MADDE", "MADEN", "MAKET",
        "MANAV", "MANGA", "MANTO", "MARKA", "MARUL", "MASUM", "MAYIN", "MAYIS", "MAZOT", "MEDYA",
        "MEKAN", "MEKİK", "MEMUR", "MERMİ", "MESAİ", "MESAJ", "METİN", "METRE", "MEZAR", "MEZUN",
        "MİMAR", "MİMİK", "MİNİK", "MİRAS", "MİZAH", "MOBİL", "MODEL", "MODÜL", "MOTEL", "MÜDÜR",
        "MÜHÜR", "MÜJDE", "NABIZ", "NADİR", "NAKİT", "NAKIŞ", "NAMAZ", "NARİN", "NASIL", "NAZAR",
        "NAZİK", "NEDEN", "NEFİS", "NEMLİ", "NESİL", "NESNE", "NEZLE", "NİÇİN", "NİKAH", "NİYET",
        "NÖBET", "NÜFUS", "OĞLAN", "OLGUN", "ONLAR", "OPERA", "OPTİK", "ORGAN", "ORTAK", "ORTAM",
        "ÖDEME", "ÖDÜNÇ", "ÖLÇEK", "ÖNDER", "ÖNERİ", "ÖNLEM", "ÖNLÜK", "ÖZGÜR", "ÖZLEM", "PABUÇ",
        "PALTO", "PANİK", "PARÇA", "PARKE", "PARTİ", "PASİF", "PATEN", "PATİK", "PEDAL", "PELÜŞ",
        "PENÇE", "PERON", "PEŞİN", "PETEK", "PİPET", "PLAKA", "PLAZA", "POKER", "POLAR", "POMPA",
        "POSTA", "POŞET", "PRENS", "PROJE", "PROVA", "PUDRA", "RADAR", "RAHAT", "RAKAM", "RAKET",
        "RAKİP", "RAMPA", "RANZA", "RAPOR", "RAUNT", "REÇEL", "REJİM", "RENDE", "ROKET", "ROZET",
        "RÜTBE", "SABIR", "SABİT", "SAĞIR", "SAHİP", "SAHNE", "SAHTE", "SAKAL", "SAKAR", "SAKİN",
        "SAKLI", "SAKSI", "SALÇA", "SALGI", "SAMAN", "SANAL", "SANIK", "SANKİ", "SARGI", "SARMA",
        "SATEN", "SATIR", "SATIŞ", "SAVCI", "SAYFA", "SAYGI", "SAYIN", "SEBEP", "SEÇİM", "SEDEF",
        "SEDYE", "SEFER", "SEHPA", "SEKİZ", "SELAM", "SENET", "SEPET", "SERÇE", "SERGİ", "SERİN",
        "SERUM", "SESLİ", "SİFON", "SİHİR", "SİLAH", "SİLGİ", "SİMGE", "SİNİR", "SİNSİ", "SİPER",
        "SİREN", "SİRKE", "SİVİL", "SİVRİ", "SOĞAN", "SOLUK", "SOMON", "SOMUT", "SONRA", "SORUN",
        "SOSİS", "SOYAD", "SOYLU", "SOYUT", "SÖĞÜT", "SÖZCÜ", "SÖZLÜ", "SPREY", "STAND", "START",
        "STRES", "SUBAY", "SUÇLU", "SUFLE", "SUMAK", "SUNUM", "SURAT", "ŞAKAK", "ŞEKİL", "ŞERİT",
        "ŞİRİN", "ŞOFÖR", "ŞÖLEN", "ŞUBAT", "ŞÜPHE", "TABAN", "TAHIL", "TAHİN", "TAKAS", "TAKİP",
        "TAKLA", "TAKSİ", "TALEP", "TAMAM", "TAMİR", "TANIK", "TANIM", "TARAF", "TARAK", "TARLA",
        "TAŞIT", "TAVAN", "TAVIR", "TAVLA", "TAVUS", "TAYFA", "TAYİN", "TEKİR", "TEKME", "TELAŞ",
        "TELİF", "TEMAS", "TEMEL", "TEMPO", "TENHA", "TENİS", "TENTE", "TEORİ", "TEPKİ", "TEPSİ",
        "TERAS", "TERİM", "TERLİ", "TESTİ", "TETİK", "TEYZE", "TIRAŞ", "TOPUK", "TORUN", "TOZLU",
        "TÖREN", "TREND", "TRİKO", "TUĞLA", "TULUM", "TUNİK", "TURBO", "TURNA", "TURŞU", "TURTA",
        "TUTAR", "TUTKU", "TUTUM", "TUVAL", "TUZAK", "TUZLU", "TÜFEK", "TÜRKÜ", "TÜTSÜ", "TÜTÜN",
        "UĞRAŞ", "UNSUR", "UNVAN", "UYARI", "UYGAR", "UYGUN", "UYSAL", "ÜÇGEN", "ÜNİTE", "ÜNLEM",
        "ÜSLUP", "ÜSTAT", "ÜSTÜN", "ÜZGÜN", "VAGON", "VAKIF", "VAKİT", "VALİZ", "VARIŞ", "VEFAT",
        "VEKİL", "VERGİ", "VERİM", "VEZİR", "VİLLA", "VİRAJ", "VİRAL", "VİRÜS", "VİTES", "VOKAL",
        "VURUŞ", "YAĞIŞ", "YAĞLI", "YAKIN", "YAKIT", "YAKUT", "YAMAÇ", "YAMAN", "YANAK", "YANIK",
        "YAPAY", "YAPIT", "YARGI", "YARIM", "YARIŞ", "YASAK", "YASAL", "YAŞLI", "YATAY", "YAVRU",
        "YAYLA", "YAZIK", "YEDEK", "YEĞEN", "YELEK", "YEMİN", "YEMİŞ", "YENGE", "YEREL", "YERLİ",
        "YETER", "YETİM", "YETKİ", "YIĞIN", "YIKIM", "YOĞUN", "YOKSA", "YONCA", "YOSUN", "YUDUM",
        "YUFKA", "YUMRU", "YÜZDE", "YÜZEY", "ZALİM", "ZAMİR", "ZANLI", "ZARAR", "ZARİF", "ZATEN",
        "ZAYIF", "ZEHİR", "ZEMİN", "ZERRE", "ZIMBA", "ZİHİN", "ZİNDE", "ZİRVE", "ZİYAN", "ZORBA",
        "ZORLU", "ZURNA"
    ],
    6: [
        "ADALET", "AKBABA", "AKRABA", "ANANAS", "ANTİKA", "ARALIK", "ARTİST", "ASFALT", "ATELYE",
        "AVUKAT", "BADANA", "BALİNA", "BALKON", "BARDAK", "BAŞARI", "BAŞKAN", "BAYKUŞ", "BAYRAK", "BEDAVA",
        "BENZİN", "BİFTEK", "BİKİNİ", "BİLGİN", "BONCUK", "BOYNUZ", "BROŞÜR", "BULGUR", "BULVAR",
        "BÜLBÜL", "CAMBAZ", "CENNET", "CERRAH", "CEYLAN", "CİVCİV", "ÇAKMAK", "ÇARŞAF", "ÇAVDAR", "ÇELENK",
        "ÇİFTÇİ", "ÇİĞDEM", "ÇİRKİN", "DAKİKA", "DEFİNE", "DEPREM", "DERNEK", "DESTAN", "DEVRİM", "DİKKAT",
        "DOKTOR", "DOLMUŞ", "DÜRÜST", "DÜŞMAN", "ECZANE", "EFSANE", "EĞİTİM", "ELBİSE", "EMEKLİ", "ENERJİ",
        "ENİŞTE", "ERİŞTE", "FATURA", "FIRSAT", "FİNCAN", "FUTBOL", "GALERİ", "GARSON", "GAZETE", "GEÇMİŞ",
        "GERÇEK", "GOFRET", "GÖZLÜK", "GRAFİK", "GURBET", "GÜMRÜK", "GÜNDÜZ", "HARİKA", "HARİTA", "HASRET",
        "HATIRA", "HAYVAN", "HAZİNE", "HEDİYE", "HERKES", "HEYKEL", "HIRSIZ", "HİKAYE", "HİZMET", "HORTUM",
        "IZGARA", "İÇECEK", "İLİŞKİ", "İNŞAAT", "İSKELE", "İŞARET", "KADİFE", "KALİTE", "KALKAN", "KAMERA",
        "KANTİN", "KAPLAN", "KAPTAN", "KARDEŞ", "KARPUZ", "KARTAL", "KASABA", "KAYISI", "KAYMAK", "KEKLİK",
        "KELİME", "KİBRİT", "KLAVYE", "KOLTUK", "KOMEDİ", "KONSER", "KORSAN", "KOVBOY", "KRAVAT",
        "KUMSAL", "KURBAN", "KÜLTÜR", "KÜNEFE", "LAHANA", "LASTİK", "LAVABO", "LEOPAR", "LEYLEK", "LEZZET",
        "MACERA", "MAĞARA", "MAĞAZA", "MAKİNE", "MAKYAJ", "MANKEN", "MARKET", "MAYMUN", "MEKTUP", "MELODİ",
        "MENDİL", "MERCAN", "MERKEZ", "MERMER", "MESAFE", "MESLEK", "MEVSİM", "MEYDAN", "MİLYON",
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
        "ADAPTÖR", "AĞIRLIK", "AKADEMİ", "AKROBAT", "AKUSTİK", "AMBALAJ", "ANAYASA",
        "ANLAYIŞ", "ARKADAŞ", "ARMAĞAN", "ASANSÖR", "ASİSTAN", "ASPİRİN", "ATASÖZÜ", "AVANTAJ", "AYRINTI",
        "BAHARAT", "BAKLAVA", "BAKTERİ", "BALIKÇI", "BANKACI", "BASAMAK", "BAŞKENT", "BAŞVURU", "BATARYA", "BERABER",
        "BEREKET", "BEZELYE", "BİLANÇO", "BİLEZİK", "BONFİLE", "BULMACA", "BUZDAĞI", "BÜYÜTEÇ", "CANAVAR",
        "CEMİYET", "CESARET", "CEZAEVİ", "CİNAYET", "ÇARESİZ", "ÇAYHANE", "ÇEKİRGE", "ÇEKMECE", "ÇEŞİTLİ", "ÇİÇEKÇİ",
        "ÇİZELGE", "DANIŞMA", "DAVETLİ", "DEĞERLİ", "DEMİRCİ", "DENEYİM", "DENİZCİ", "DEŞİFRE", "DİJİTAL", "DİNAMİK",
        "DİNAMİT", "DİPLOMA", "DİYALOG", "DOKTORA", "DOLUNAY", "DOMATES", "DONANIM", "DOSTLUK", "DURUŞMA", "DÜŞÜNCE",
        "DÜZENLİ", "EĞİTİCİ", "EĞLENCE", "EHLİYET", "EKİPMAN", "EKONOMİ", "ELDİVEN", "ELEMENT", "EMLAKÇI",
        "EMNİYET", "ENGELLİ", "ENGİNAR", "ENSTİTÜ", "EROZYON", "EŞİTLİK", "EVLİLİK", "FABRİKA", "FAKÜLTE",
        "FANATİK", "FANTEZİ", "FASULYE", "FELSEFE", "FENOMEN", "FERİBOT", "FIRTINA", "FISILTI", "FİLDİŞİ", "FİLOZOF",
        "FOLKLOR", "FRAGMAN", "GALAKSİ", "GANİMET", "GARANTİ", "GEBELİK", "GELENEK", "GENÇLİK", "GENETİK",
        "GEZEGEN", "GIRTLAK", "GİRİŞİM", "GİZEMLİ", "GÖKTAŞI", "GÖKYÜZÜ", "GÖNÜLLÜ", "GÖREVLİ", "GÖRÜNTÜ", "GÖSTERİ",
        "GÜLÜCÜK", "GÜRÜLTÜ", "GÜVENLİ", "GÜVERTE", "HABERCİ", "HAKARET", "HAKİKAT", "HAREKET", "HEMŞİRE", "HEYECAN",
        "HOLDİNG", "HOŞGÖRÜ", "HUKUKÇU", "HÜKÜMET", "IHLAMUR", "ISPANAK", "İHRACAT", "İHTİMAL", "İHTİYAÇ", "İKTİDAR",
        "İKTİSAT", "İLKOKUL", "İMTİHAN", "İNDİRİM", "İNTİKAM", "İSKELET", "İSTİKLAL", "İŞKEMBE",
        "İŞLETME", "İTTİFAK", "İYİMSER", "İZMARİT", "JELATİN", "JENERİK", "KABAHAT",
        "KABURGA", "KADAYIF", "KAHVECİ", "KALAMAR", "KAMYON", "KANARYA", "KANGURU", "KAPLICA", "KAPÜŞON",
        "KARAKOL", "KARAMEL", "KARAVAN", "KARINCA", "KARİDES", "KARİZMA", "KASIRGA", "KATALOG", "KAVANOZ",
        "KEBAPÇI", "KEFALET", "KEMENÇE", "KERESTE", "KESTANE", "KILAVUZ", "KIRMIZI", "KISKANÇ", "KIYAFET",
        "KIYAMET", "KIZAMIK", "KİFAYET", "KİRALIK", "KİREMİT", "KİŞİSEL", "KİŞİLİK", "KİTAPÇI", "KLARNET",
        "KOCAMAN", "KOKOREÇ", "KOKTEYL", "KOLONYA", "KOMANDO", "KOMİSER", "KOMUTAN", "KONFETİ", "KONTROL", "KORİDOR",
        "KORKUNÇ", "KOZALAK", "KRALİÇE", "KRİSTAL", "KUMANDA", "KUMBARA", "KUNDURA", "KURDELA", "KUYUMCU", "KÜRESEL"
    ]
};

function initCuratedDictionary() {
    for (const len of [4, 5, 6, 7]) {
        VALID_DICTIONARY[len].clear();
        TARGET_POOLS[len] = [];
        const seen = new Set();
        for (const raw of (CURATED_WORDS[len] || [])) {
            const w = toTurkishUpper(raw);
            if (w.length === len && TR_REGEX.test(w) && !seen.has(w)) {
                seen.add(w);
                VALID_DICTIONARY[len].add(w);
                TARGET_POOLS[len].push(w);
            }
        }
    }
}

initCuratedDictionary();

async function loadExtendedDictionary() {
    const urls = [
        'https://raw.githubusercontent.com/mertemin/turkish-word-list/master/words.txt',
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/ortak_kelimeler.txt',
        'https://raw.githubusercontent.com/otuncelli/turkish-dictionary/master/turkce_kelime_listesi.txt',
        'https://raw.githubusercontent.com/anilyilmaz/turkish-words/master/words.txt',
        'https://raw.githubusercontent.com/ahmetax/trstop/master/trstop.txt',
        'https://raw.githubusercontent.com/CanNuhlar/Turkce-Kelime-Listesi/master/turkce_kelime_listesi.txt',
        'https://raw.githubusercontent.com/kaganisildak/turkish-word-list/master/words.txt',
        'https://raw.githubusercontent.com/ozgurcan/turkish-word-list/master/words.txt'
    ];
    let added = 0;
    for (const url of urls) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
            if (!res.ok) continue;
            const text = await res.text();
            const lines = text.split(/\r?\n/);
            for (const line of lines) {
                const rawToken = line.split(/[,\t; ]/)[0];
                const w = toTurkishUpper(rawToken);
                if (w.length >= 4 && w.length <= 7 && TR_REGEX.test(w)) {
                    if (!VALID_DICTIONARY[w.length].has(w)) {
                        VALID_DICTIONARY[w.length].add(w);
                        added++;
                    }
                }
            }
        } catch (err) {}
    }
    console.log(`📚 Sözlük hazır! Eklenen geniş sözlük kelimesi: ${added} | Toplam: 4H=${VALID_DICTIONARY[4].size}, 5H=${VALID_DICTIONARY[5].size}, 6H=${VALID_DICTIONARY[6].size}, 7H=${VALID_DICTIONARY[7].size}`);
}

const TDK_CACHE = new Map();

async function isWordValidWithTDK(word, len) {
    if (VALID_DICTIONARY[len] && VALID_DICTIONARY[len].has(word)) return true;
    if (TDK_CACHE.has(word)) return TDK_CACHE.get(word);

    try {
        const lowerTr = word.toLocaleLowerCase('tr-TR');
        const url = `https://sozluk.gov.tr/gts?ara=${encodeURIComponent(lowerTr)}`;
        const res = await fetch(url, {
            signal: AbortSignal.timeout(3500),
            headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        if (!res.ok) {
            return false;
        }
        const data = await res.json();
        const isValid = Array.isArray(data) && data.length > 0 && !data.error;
        TDK_CACHE.set(word, isValid);
        if (isValid && VALID_DICTIONARY[len]) {
            VALID_DICTIONARY[len].add(word);
        }
        return isValid;
    } catch (err) {
        return false;
    }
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

function pickTargetWord(len, usedSet) {
    const safeLen = [4, 5, 6, 7].includes(Number(len)) ? Number(len) : 5;
    const pool = (TARGET_POOLS[safeLen] || []).filter(w => w.length === safeLen);
    if (pool.length === 0) return 'KALEM'.slice(0, safeLen);

    let candidates = pool.filter(w => !usedSet.has(w));
    if (candidates.length === 0) {
        usedSet.clear();
        candidates = pool;
    }
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    usedSet.add(chosen);
    return chosen;
}

// ============================================================================
// KULLANICI VERİ ERİŞİMİ (MONGO veya BELLEK)
// ============================================================================
function formatPublicUser(u) {
    const isHardcodedAdmin = String(u.username || '').toLowerCase() === 'admin';
    return {
        username: u.username,
        totalScore: u.totalScore || 0,
        isAdmin: Boolean(u.isAdmin || isHardcodedAdmin),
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
        loginHistory: Array.isArray(u.loginHistory) ? u.loginHistory : []
    };
}

async function getUserByUsername(username) {
    if (!username) return null;
    const raw = String(username).trim();
    const key = raw.toLowerCase();
    if (mongoConnected) {
        return UserModel.findOne({ username: new RegExp(`^${escapeRegex(raw)}$`, 'i') });
    }
    return memoryUsers.get(key) || null;
}

async function getAllUsersForAdmin() {
    if (mongoConnected) {
        const docs = await UserModel.find({}).sort({ wordsSolvedTotal: -1, wins: -1 }).lean();
        return docs.map(formatPublicUser);
    }
    return Array.from(memoryUsers.values())
        .map(formatPublicUser)
        .sort((a, b) => (b.wordsSolvedTotal - a.wordsSolvedTotal) || (b.wins - a.wins));
}

async function saveUserStats(username, { matchScoreAdd = 0, isWin = false, countGame = false, solvedLen = null, wrongCount = 0 }) {
    try {
        const raw = String(username).trim();
        const key = raw.toLowerCase();
        const inc = {};
        if (matchScoreAdd) inc.totalScore = matchScoreAdd;
        if (countGame) inc.gamesPlayed = 1;
        if (isWin) inc.wins = 1;
        if (wrongCount) inc.wrongAttempts = wrongCount;
        if (solvedLen && [4, 5, 6, 7].includes(Number(solvedLen))) {
            inc.wordsSolvedTotal = 1;
            inc[`wordsSolved${Number(solvedLen)}`] = 1;
        }

        const now = new Date();
        const hasSolvedEvent = Boolean(solvedLen && [4, 5, 6, 7].includes(Number(solvedLen)));

        if (mongoConnected) {
            const updateDoc = {};
            if (Object.keys(inc).length > 0) updateDoc.$inc = inc;
            if (hasSolvedEvent) {
                updateDoc.$push = {
                    solvedEvents: {
                        $each: [{ at: now, len: Number(solvedLen) }],
                        $slice: -1000
                    }
                };
            }
            const updated = await UserModel.findOneAndUpdate(
                { username: new RegExp(`^${escapeRegex(raw)}$`, 'i') },
                updateDoc,
                { new: true }
            );
            return updated ? formatPublicUser(updated) : null;
        } else {
            const u = memoryUsers.get(key);
            if (!u) return null;
            u.totalScore = (u.totalScore || 0) + matchScoreAdd;
            if (countGame) u.gamesPlayed = (u.gamesPlayed || 0) + 1;
            if (isWin) u.wins = (u.wins || 0) + 1;
            if (wrongCount) u.wrongAttempts = (u.wrongAttempts || 0) + wrongCount;
            if (hasSolvedEvent) {
                const l = Number(solvedLen);
                u.wordsSolvedTotal = (u.wordsSolvedTotal || 0) + 1;
                u[`wordsSolved${l}`] = (u[`wordsSolved${l}`] || 0) + 1;
                if (!Array.isArray(u.solvedEvents)) u.solvedEvents = [];
                u.solvedEvents.push({ at: now.toISOString(), len: l });
                if (u.solvedEvents.length > 1000) u.solvedEvents = u.solvedEvents.slice(-1000);
            }
            persistMemoryUsersToFile();
            return formatPublicUser(u);
        }
    } catch (err) {
        console.error('İstatistik güncelleme hatası:', err.message);
        return null;
    }
}

async function emitProfileToUser(username) {
    const u = await getUserByUsername(username);
    if (!u) return;
    const pub = formatPublicUser(u);
    for (const [, s] of io.sockets.sockets) {
        if (s.user && s.user.username.toLowerCase() === username.toLowerCase()) {
            s.emit('profile_updated', pub);
        }
    }
}

// ============================================================================
// AUTH REST ENDPOINT'LERİ
// ============================================================================
app.post('/api/register', async (req, res) => {
    try {
        const username = String(req.body.username || '').trim();
        const password = String(req.body.password || '');

        if (username.length < 3 || username.length > 16) {
            return res.status(400).json({ error: 'Kullanıcı adı 3-16 karakter arası olmalıdır.' });
        }
        if (password.length < 4) {
            return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
        }

        const existing = await getUserByUsername(username);
        if (existing) {
            return res.status(400).json({ error: 'Bu kullanıcı adı zaten alınmış.' });
        }

        const key = username.toLowerCase();
        const isFirstAdmin = key === 'admin';
        const passwordHash = hashPassword(password);
        const now = new Date();
        let createdUser;

        if (mongoConnected) {
            createdUser = await UserModel.create({
                username,
                usernameLower: key,
                passwordHash,
                isAdmin: isFirstAdmin,
                loginCount: 1,
                lastLoginAt: now,
                loginHistory: [now]
            });
        } else {
            createdUser = {
                username,
                usernameLower: key,
                passwordHash,
                totalScore: 0,
                isAdmin: isFirstAdmin,
                gamesPlayed: 0,
                wins: 0,
                wordsSolvedTotal: 0,
                wordsSolved4: 0,
                wordsSolved5: 0,
                wordsSolved6: 0,
                wordsSolved7: 0,
                wrongAttempts: 0,
                loginCount: 1,
                lastLoginAt: now.toISOString(),
                loginHistory: [now.toISOString()]
            };
            memoryUsers.set(key, createdUser);
            persistMemoryUsersToFile();
        }

        const token = createToken(createdUser.username);
        return res.json({ token, user: formatPublicUser(createdUser) });
    } catch (err) {
        return res.status(500).json({ error: 'Kayıt sırasında hata oluştu.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const username = String(req.body.username || '').trim();
        const password = String(req.body.password || '');

        if (!username || !password) {
            return res.status(400).json({ error: 'Kullanıcı adı ve şifre zorunludur.' });
        }

        const user = await getUserByUsername(username);
        if (!user || !verifyPassword(password, user.passwordHash)) {
            return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
        }

        const now = new Date();
        if (mongoConnected) {
            user.loginCount = (user.loginCount || 0) + 1;
            user.lastLoginAt = now;
            if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
            user.loginHistory.unshift(now);
            if (user.loginHistory.length > 50) {
                user.loginHistory = user.loginHistory.slice(0, 50);
            }
            await user.save();
        } else {
            user.loginCount = (user.loginCount || 0) + 1;
            user.lastLoginAt = now.toISOString();
            if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
            user.loginHistory.unshift(now.toISOString());
            if (user.loginHistory.length > 50) {
                user.loginHistory = user.loginHistory.slice(0, 50);
            }
            persistMemoryUsersToFile();
        }

        const token = createToken(user.username);
        return res.json({ token, user: formatPublicUser(user) });
    } catch (err) {
        return res.status(500).json({ error: 'Giriş sırasında hata oluştu.' });
    }
});

app.get('/api/me', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const decoded = verifyToken(token);
    if (!decoded || !decoded.username) {
        return res.status(401).json({ error: 'Oturum geçersiz.' });
    }
    const user = await getUserByUsername(decoded.username);
    if (!user) {
        return res.status(401).json({ error: 'Kullanıcı bulunamadı.' });
    }
    return res.json({ user: formatPublicUser(user) });
});

app.get('/api/check-word', async (req, res) => {
    try {
        const word = toTurkishUpper(req.query.word || '');
        const len = word.length;
        if (len < 4 || len > 7 || !TR_REGEX.test(word)) {
            return res.json({ valid: false });
        }
        const valid = await isWordValidWithTDK(word, len);
        return res.json({ valid });
    } catch (err) {
        return res.json({ valid: false });
    }
});

// Single player ve multiplayer için tek kaynak (ortak) kelime havuzu endpoint'i
app.get('/api/words', (req, res) => {
    return res.json({
        4: TARGET_POOLS[4] || [],
        5: TARGET_POOLS[5] || [],
        6: TARGET_POOLS[6] || [],
        7: TARGET_POOLS[7] || []
    });
});

// ============================================================================
// LİDERLİK TABLOSU VE 120 SN HIZLI YARIŞ SKOR ENDPOINT'LERİ
// ============================================================================
function getPeriodCutoff(period) {
    const now = Date.now();
    if (period === 'week') return now - 7 * 24 * 60 * 60 * 1000;
    if (period === 'month') return now - 30 * 24 * 60 * 60 * 1000;
    return 0;
}

app.post('/api/rush-score', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
        const decoded = verifyToken(token);
        if (!decoded || !decoded.username) {
            return res.status(401).json({ error: 'Oturum geçersiz.' });
        }
        const len = Number(req.body.wordLength);
        const score = Number(req.body.score);
        if (![4, 5, 6, 7].includes(len) || !Number.isFinite(score) || score < 0) {
            return res.status(400).json({ error: 'Geçersiz skor.' });
        }
        const user = await getUserByUsername(decoded.username);
        if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        const now = new Date();
        const entry = { at: now, len, score: Math.floor(score) };
        if (mongoConnected) {
            await UserModel.findOneAndUpdate(
                { username: new RegExp(`^${escapeRegex(user.username)}$`, 'i') },
                { $push: { rushScores: { $each: [entry], $slice: -500 } } }
            );
        } else {
            if (!Array.isArray(user.rushScores)) user.rushScores = [];
            user.rushScores.push({ at: now.toISOString(), len, score: Math.floor(score) });
            if (user.rushScores.length > 500) user.rushScores = user.rushScores.slice(-500);
            persistMemoryUsersToFile();
        }
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: 'Skor kaydedilemedi.' });
    }
});

app.get('/api/rush-best', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
        const decoded = verifyToken(token);
        if (!decoded || !decoded.username) {
            return res.status(401).json({ error: 'Oturum geçersiz.' });
        }
        const len = Number(req.query.len || 4);
        if (![4, 5, 6, 7].includes(len)) {
            return res.status(400).json({ error: 'Geçersiz uzunluk.' });
        }
        const user = await getUserByUsername(decoded.username);
        if (!user) return res.json({ bestScore: 0 });
        const scores = Array.isArray(user.rushScores) ? user.rushScores : [];
        let best = 0;
        for (const r of scores) {
            if (Number(r.len) === len && Number(r.score) > best) {
                best = Number(r.score);
            }
        }
        return res.json({ bestScore: best });
    } catch (err) {
        return res.status(500).json({ error: 'Rekor alınamadı.' });
    }
});

app.get('/api/leaderboard/general', async (req, res) => {
    try {
        const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'all';
        const cutoff = getPeriodCutoff(period);
        const users = mongoConnected
            ? await UserModel.find({}).lean()
            : Array.from(memoryUsers.values());

        const ranking = users.map(u => {
            let score = 0;
            if (period === 'all') {
                score = u.wordsSolvedTotal || 0;
            } else {
                const events = Array.isArray(u.solvedEvents) ? u.solvedEvents : [];
                score = events.filter(ev => {
                    const t = new Date(ev.at).getTime();
                    return !Number.isNaN(t) && t >= cutoff;
                }).length;
            }
            return {
                username: u.username,
                score,
                totalAllTime: u.wordsSolvedTotal || 0
            };
        })
        .filter(item => item.score > 0 || period === 'all')
        .sort((a, b) => (b.score - a.score) || (b.totalAllTime - a.totalAllTime))
        .slice(0, 50);

        return res.json({ period, ranking });
    } catch (err) {
        return res.status(500).json({ error: 'Liderlik tablosu alınamadı.' });
    }
});

app.get('/api/leaderboard/rush', async (req, res) => {
    try {
        const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'all';
        const len = Number(req.query.len || 5);
        if (![4, 5, 6, 7].includes(len)) {
            return res.status(400).json({ error: 'Geçersiz kelime uzunluğu.' });
        }
        const cutoff = getPeriodCutoff(period);
        const users = mongoConnected
            ? await UserModel.find({}).lean()
            : Array.from(memoryUsers.values());

        const ranking = [];
        for (const u of users) {
            const scores = Array.isArray(u.rushScores) ? u.rushScores : [];
            let best = 0;
            for (const s of scores) {
                if (Number(s.len) !== len) continue;
                const t = new Date(s.at).getTime();
                if (period === 'all' || (!Number.isNaN(t) && t >= cutoff)) {
                    if (Number(s.score) > best) best = Number(s.score);
                }
            }
            if (best > 0) {
                ranking.push({ username: u.username, score: best });
            }
        }
        ranking.sort((a, b) => b.score - a.score);
        return res.json({ period, len, ranking: ranking.slice(0, 50) });
    } catch (err) {
        return res.status(500).json({ error: 'Hızlı yarış tablosu alınamadı.' });
    }
});

// ============================================================================
// ADMİN PANELİ ENDPOINT'LERİ (SADECE isAdmin = true OLANLAR ERİŞEBİLİR)
// ============================================================================
async function requireAdmin(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const decoded = verifyToken(token);
    if (!decoded || !decoded.username) {
        return res.status(401).json({ error: 'Oturum geçersiz.' });
    }
    const user = await getUserByUsername(decoded.username);
    if (!user || !formatPublicUser(user).isAdmin) {
        return res.status(403).json({ error: 'Bu işlem için admin yetkisi gerekir.' });
    }
    req.adminUser = user;
    next();
}

app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    try {
        const users = await getAllUsersForAdmin();
        const activeRooms = Array.from(rooms.values()).map(r => ({
            roomCode: r.roomCode,
            status: r.status,
            wordLengthMode: r.wordLengthMode,
            wordLength: r.wordLength,
            roundsPlayed: r.roundsPlayed,
            totalRounds: r.totalRounds,
            turnTimeLeft: r.turnTimeLeft,
            players: r.players.map(p => ({ username: p.username, matchScore: p.matchScore }))
        }));
        const dictionaryCount =
            VALID_DICTIONARY[4].size +
            VALID_DICTIONARY[5].size +
            VALID_DICTIONARY[6].size +
            VALID_DICTIONARY[7].size;

        return res.json({ users, rooms: activeRooms, dictionaryCount });
    } catch (err) {
        return res.status(500).json({ error: 'Admin verisi alınamadı.' });
    }
});

app.post('/api/admin/set-role', requireAdmin, async (req, res) => {
    try {
        const targetUsername = String(req.body.username || '').trim();
        const isAdminFlag = Boolean(req.body.isAdmin);
        if (!targetUsername) {
            return res.status(400).json({ error: 'Kullanıcı adı zorunludur.' });
        }
        const key = targetUsername.toLowerCase();
        if (key === 'admin' && !isAdminFlag) {
            return res.status(400).json({ error: 'Ana admin yetkisi kaldırılamaz.' });
        }

        if (mongoConnected) {
            await UserModel.findOneAndUpdate(
                { username: new RegExp(`^${escapeRegex(targetUsername)}$`, 'i') },
                { $set: { isAdmin: isAdminFlag } }
            );
        } else {
            const u = memoryUsers.get(key);
            if (u) u.isAdmin = isAdminFlag;
        }
        await emitProfileToUser(targetUsername);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: 'Yetki güncellenemedi.' });
    }
});

app.delete('/api/admin/rooms/:roomCode', requireAdmin, (req, res) => {
    const code = String(req.params.roomCode || '').trim();
    const room = rooms.get(code);
    if (!room) return res.status(404).json({ error: 'Oda bulunamadı.' });

    clearRoomTimer(room);
    io.to(code).emit('opponent_left', 'Bu oda yönetici tarafından kapatıldı.');
    for (const p of room.players) {
        socketToRoom.delete(p.socketId);
    }
    rooms.delete(code);
    return res.json({ ok: true });
});

// ============================================================================
// ÇOK OYUNCULU ODA VE OYUN MOTORU (KLASİK + ORTAK KELİME + TURNUVA MODU)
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

function getRoomPublicState(room) {
    return {
        roomCode: room.roomCode,
        gameMode: room.gameMode,
        status: room.status,
        wordLengthMode: room.wordLengthMode,
        wordLength: room.wordLength,
        totalRounds: room.totalRounds,
        roundsPlayed: room.roundsPlayed,
        activePlayerIndex: room.activePlayerIndex,
        turnTimeLeft: room.turnTimeLeft,
        isSteal: room.isSteal,
        lockedToOnePlayer: room.lockedToOnePlayer || false,
        currentQuestionPrize: room.currentQuestionPrize || null,
        stageLabel: room.stageLabel || null,
        knownCorrect: room.knownCorrect,
        guesses: room.guesses,
        players: room.players.map(p => ({
            username: p.username,
            matchScore: p.matchScore
        })),
        bannerMsg: room.bannerMsg,
        revealedWord: room.status === 'REVEAL' ? room.targetWord : null,
        winnerUsername: room.winnerUsername || null,
        rematchRequestedBy: room.rematchRequestedBy || null,
        rematchSettings: room.rematchSettings || null,
        playedWords: Array.isArray(room.playedWords) ? room.playedWords : []
    };
}

function emitRoomState(room) {
    io.to(room.roomCode).emit('room_state', getRoomPublicState(room));
}

function clearRoomTimer(room) {
    if (room.timerId) {
        clearInterval(room.timerId);
        room.timerId = null;
    }
    if (room.nextTimeout) {
        clearTimeout(room.nextTimeout);
        room.nextTimeout = null;
    }
}

function pickRoundLength(room) {
    if (room.gameMode === 'tournament') {
        const idx = room.roundsPlayed;
        if (idx < 6) return 4;
        if (idx < 12) return 5;
        if (idx < 16) return 5;
        return 6;
    }
    if (room.wordLengthMode === 'mix') {
        const opts = [4, 5, 6, 7];
        return opts[Math.floor(Math.random() * opts.length)];
    }
    return Number(room.wordLengthMode) || 5;
}

function getTurnDuration(room) {
    if (room.gameMode === 'shared') return 15;
    if (room.gameMode === 'tournament') {
        if (room.roundsPlayed >= 12) return 15;
        return 45;
    }
    return 45;
}

function getQuestionPrize(room) {
    if (room.gameMode === 'tournament') {
        if (room.roundsPlayed < 6) return 1000;
        if (room.roundsPlayed < 12) return 2000;
        return 3000;
    }
    return 1000;
}

function getStageLabel(room) {
    if (room.gameMode !== 'tournament') return null;
    const idx = room.roundsPlayed;
    if (idx < 6) return `1. ETAP (${idx + 1}/6) • 4 HARF • ÇALMA YOK`;
    if (idx < 12) return `2. ETAP (${idx - 5}/6) • 5 HARF • ÇALMA VAR`;
    if (idx < 16) return `3. ETAP (${idx - 11}/4) • 5 HARF • ORTAK KELİME`;
    return `4. ETAP (${idx - 15}/4) • 6 HARF • ORTAK KELİME`;
}

function startTurnTimer(room) {
    if (room.timerId) clearInterval(room.timerId);
    const dur = getTurnDuration(room);
    room.turnTimeLeft = room.isSteal ? 15 : dur;
    io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });

    room.timerId = setInterval(() => {
        if (room.status !== 'PLAYING') {
            clearInterval(room.timerId);
            room.timerId = null;
            return;
        }
        room.turnTimeLeft -= 1;
        io.to(room.roomCode).emit('timer_tick', { timeLeft: room.turnTimeLeft });
        if (room.turnTimeLeft <= 0) {
            clearInterval(room.timerId);
            room.timerId = null;
            handleTurnTimeout(room);
        }
    }, 1000);
}

function isSharedPhase(room) {
    return room.gameMode === 'shared' || (room.gameMode === 'tournament' && room.roundsPlayed >= 12);
}

function handleTurnTimeout(room) {
    const activePlayer = room.players[room.activePlayerIndex];
    if (!activePlayer) return;

    if (isSharedPhase(room)) {
        if (!room.lockedToOnePlayer) {
            room.lockedToOnePlayer = true;
            room.activePlayerIndex = 1 - room.activePlayerIndex;
            if (room.gameMode === 'tournament') {
                room.currentQuestionPrize = Math.max(1000, (room.currentQuestionPrize || 3000) - 1000);
            }
            const nextP = room.players[room.activePlayerIndex];
            room.bannerMsg = `⏱️ SÜRE DOLDU! KELİME ${nextP.username}'E GEÇTİ!`;
            emitRoomState(room);
            startTurnTimer(room);
        } else {
            finishRound(room, null, `⏱️ SÜRE DOLDU! DOĞRU KELİME: ${room.targetWord}`);
        }
        return;
    }

    if (!room.isSteal) {
        const allowSteal = room.gameMode === 'classic' || (room.gameMode === 'tournament' && room.roundsPlayed >= 6 && room.roundsPlayed < 12);
        if (allowSteal) {
            room.isSteal = true;
            room.activePlayerIndex = 1 - room.activePlayerIndex;
            const stealer = room.players[room.activePlayerIndex];
            room.bannerMsg = `⏱️ SÜRE DOLDU! ÇALMA HAKKI: ${stealer.username} (15 SN)!`;
            emitRoomState(room);
            startTurnTimer(room);
            return;
        }
    }

    finishRound(room, null, `⏱️ SÜRE DOLDU! DOĞRU KELİME: ${room.targetWord}`);
}

function startNewRound(room) {
    clearRoomTimer(room);
    if (room.roundsPlayed >= room.totalRounds) {
        finishMatch(room);
        return;
    }

    room.status = 'PLAYING';
    room.wordLength = pickRoundLength(room);
    room.targetWord = pickTargetWord(room.wordLength, room.usedWords);
    room.guesses = [];
    room.knownCorrect = new Array(room.wordLength).fill(null);
    room.knownCorrect[0] = room.targetWord[0];
    room.isSteal = false;
    room.lockedToOnePlayer = false;
    room.currentQuestionPrize = getQuestionPrize(room);
    room.stageLabel = getStageLabel(room);

    if (room.gameMode === 'tournament') {
        if (room.roundsPlayed < 12) {
            room.activePlayerIndex = room.roundsPlayed % 2;
        } else {
            room.activePlayerIndex = (room.roundsPlayed - 12) % 2;
        }
    } else {
        room.activePlayerIndex = room.roundsPlayed % 2;
    }

    const activeP = room.players[room.activePlayerIndex];
    const prefix = room.stageLabel ? `[${room.stageLabel}] ` : '';
    room.bannerMsg = `${prefix}SIRA: ${activeP.username} (${room.wordLength} HARF)`;

    emitRoomState(room);
    startTurnTimer(room);
}

async function finishRound(room, winnerPlayer, message) {
    clearRoomTimer(room);
    room.status = 'REVEAL';
    room.bannerMsg = message;

    if (!Array.isArray(room.playedWords)) room.playedWords = [];
    if (room.targetWord) {
        room.playedWords.push({
            word: room.targetWord,
            solved: Boolean(winnerPlayer),
            winner: winnerPlayer ? winnerPlayer.username : null
        });
    }

    if (winnerPlayer) {
        let prize = room.currentQuestionPrize || 1000;
        let bonusMsg = '';

        if (room.gameMode === 'tournament') {
            if (room.roundsPlayed < 6) {
                winnerPlayer.stage1Solved = (winnerPlayer.stage1Solved || 0) + 1;
                if (winnerPlayer.stage1Solved === 3) {
                    prize += 1000;
                    bonusMsg = ' (+1.000 ₺ 3/3 SERİ BONUSU!)';
                }
            } else if (room.roundsPlayed >= 6 && room.roundsPlayed < 12 && !room.isSteal && room.guesses.length === 1) {
                prize += 1000;
                bonusMsg = ' (+1.000 ₺ TEKTE BİLME BONUSU!)';
            }
        }

        winnerPlayer.matchScore += prize;
        if (bonusMsg) room.bannerMsg = `${message}${bonusMsg}`;

        await saveUserStats(winnerPlayer.username, {
            matchScoreAdd: prize,
            solvedLen: room.wordLength
        });
        await emitProfileToUser(winnerPlayer.username);
    }

    emitRoomState(room);

    room.nextTimeout = setTimeout(() => {
        room.roundsPlayed += 1;
        startNewRound(room);
    }, 3200);
}

async function finishMatch(room) {
    clearRoomTimer(room);
    room.status = 'FINISHED';
    room.rematchRequestedBy = null;
    room.rematchSettings = null;

    const p0 = room.players[0];
    const p1 = room.players[1];
    if (!p0 || !p1) return;

    if (p0.matchScore > p1.matchScore) {
        room.winnerUsername = p0.username;
    } else if (p1.matchScore > p0.matchScore) {
        room.winnerUsername = p1.username;
    } else {
        room.winnerUsername = 'BERABERE';
    }

    await saveUserStats(p0.username, {
        countGame: true,
        isWin: room.winnerUsername === p0.username
    });
    await saveUserStats(p1.username, {
        countGame: true,
        isWin: room.winnerUsername === p1.username
    });
    await emitProfileToUser(p0.username);
    await emitProfileToUser(p1.username);

    room.bannerMsg = room.winnerUsername === 'BERABERE'
        ? 'MAÇ BERABERE BİTTİ!'
        : `🏆 MAÇI KAZANAN: ${room.winnerUsername}`;
    emitRoomState(room);
}

// ============================================================================
// SOCKET.IO BAĞLANTI VE OLAY YÖNETİMİ
// ============================================================================
io.use(async (socket, next) => {
    try {
        const token = socket.handshake.auth && socket.handshake.auth.token;
        const decoded = verifyToken(token);
        if (!decoded || !decoded.username) {
            return next(new Error('Yetkisiz bağlantı.'));
        }
        const user = await getUserByUsername(decoded.username);
        if (!user) {
            return next(new Error('Kullanıcı bulunamadı.'));
        }
        socket.user = formatPublicUser(user);
        next();
    } catch (err) {
        next(new Error('Doğrulama hatası.'));
    }
});

io.on('connection', (socket) => {
    socket.on('create_room', ({ gameMode, wordLengthMode, totalRounds }) => {
        const prevRoomCode = socketToRoom.get(socket.id);
        if (prevRoomCode) {
            const prevRoom = rooms.get(prevRoomCode);
            if (prevRoom) {
                clearRoomTimer(prevRoom);
                socket.leave(prevRoomCode);
                rooms.delete(prevRoomCode);
            }
            socketToRoom.delete(socket.id);
        }

        const safeMode = ['classic', 'shared', 'tournament'].includes(gameMode) ? gameMode : 'classic';
        const safeLenMode = wordLengthMode === 'mix' ? 'mix' : ([4, 5, 6, 7].includes(Number(wordLengthMode)) ? Number(wordLengthMode) : 5);
        const safeRounds = safeMode === 'tournament' ? 20 : ([4, 6, 8].includes(Number(totalRounds)) ? Number(totalRounds) : 6);

        const roomCode = generateRoomCode();
        const room = {
            roomCode,
            gameMode: safeMode,
            status: 'WAITING',
            wordLengthMode: safeLenMode,
            wordLength: safeLenMode === 'mix' ? 5 : safeLenMode,
            totalRounds: safeRounds,
            roundsPlayed: 0,
            activePlayerIndex: 0,
            turnTimeLeft: 45,
            isSteal: false,
            lockedToOnePlayer: false,
            currentQuestionPrize: null,
            stageLabel: null,
            usedWords: new Set(),
            playedWords: [],
            targetWord: '',
            knownCorrect: [],
            guesses: [],
            players: [{
                socketId: socket.id,
                username: socket.user.username,
                matchScore: 0,
                stage1Solved: 0
            }],
            bannerMsg: 'Rakip bekleniyor...',
            timerId: null,
            nextTimeout: null,
            rematchRequestedBy: null,
            rematchSettings: null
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
            socket.emit('room_error', 'Oda bulunamadı. Lütfen 6 haneli kodu kontrol edin.');
            return;
        }
        if (room.players.length >= 2) {
            socket.emit('room_error', 'Bu oda dolu.');
            return;
        }
        if (room.players.some(p => p.username.toLowerCase() === socket.user.username.toLowerCase())) {
            socket.emit('room_error', 'Zaten bu odadasınız.');
            return;
        }

        room.players.push({
            socketId: socket.id,
            username: socket.user.username,
            matchScore: 0,
            stage1Solved: 0
        });
        socketToRoom.set(socket.id, code);
        socket.join(code);
        startNewRound(room);
    });

    socket.on('submit_guess', async ({ roomCode, guess }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'PLAYING') return;

        const activePlayer = room.players[room.activePlayerIndex];
        if (!activePlayer || activePlayer.socketId !== socket.id) return;

        const cleanGuess = toTurkishUpper(guess);
        if (cleanGuess.length !== room.wordLength || !TR_REGEX.test(cleanGuess)) return;

        if (cleanGuess[0] !== room.targetWord[0]) {
            socket.emit('duplicate_guess_warning', `Kelime "${room.targetWord[0]}" harfiyle başlamalıdır!`);
            return;
        }

        if (room.guesses.some(g => g.word === cleanGuess)) {
            socket.emit('duplicate_guess_warning', `"${cleanGuess}" kelimesi zaten denendi!`);
            return;
        }

        const isValid = cleanGuess === room.targetWord || await isWordValidWithTDK(cleanGuess, room.wordLength);
        if (!isValid) {
            socket.emit('duplicate_guess_warning', `"${cleanGuess}" kelimesi sözlükte yok! Geçerli bir kelime yaz.`);
            return;
        }

        const statuses = evaluateGuess(cleanGuess, room.targetWord);
        statuses.forEach((st, i) => {
            if (st === 'correct') room.knownCorrect[i] = cleanGuess[i];
        });

        room.guesses.push({
            word: cleanGuess,
            statuses,
            by: activePlayer.username
        });

        if (statuses.every(s => s === 'correct')) {
            finishRound(room, activePlayer, `🎉 ${activePlayer.username} BİLDİ: ${room.targetWord}`);
            return;
        }

        await saveUserStats(activePlayer.username, { wrongCount: 1 });
        await emitProfileToUser(activePlayer.username);

        if (isSharedPhase(room)) {
            if (room.guesses.length >= 5) {
                finishRound(room, null, `❌ HAK DOLDU! DOĞRU KELİME: ${room.targetWord}`);
                return;
            }
            if (!room.lockedToOnePlayer) {
                room.activePlayerIndex = 1 - room.activePlayerIndex;
                const nextP = room.players[room.activePlayerIndex];
                room.bannerMsg = `SIRA: ${nextP.username} (${room.wordLength} HARF)`;
            } else {
                room.bannerMsg = `SIRA: ${activePlayer.username} (TEK HAK)`;
            }
            emitRoomState(room);
            startTurnTimer(room);
            return;
        }

        if (room.isSteal) {
            finishRound(room, null, `❌ ÇALMA BAŞARISIZ! DOĞRU KELİME: ${room.targetWord}`);
            return;
        }

        if (room.guesses.length >= 5) {
            const allowSteal = room.gameMode === 'classic' || (room.gameMode === 'tournament' && room.roundsPlayed >= 6 && room.roundsPlayed < 12);
            if (allowSteal) {
                room.isSteal = true;
                room.activePlayerIndex = 1 - room.activePlayerIndex;
                const stealer = room.players[room.activePlayerIndex];
                room.bannerMsg = `🔥 5 HAK DOLDU! ÇALMA HAKKI: ${stealer.username} (15 SN)!`;
                emitRoomState(room);
                startTurnTimer(room);
            } else {
                finishRound(room, null, `❌ HAK DOLDU! DOĞRU KELİME: ${room.targetWord}`);
            }
            return;
        }

        emitRoomState(room);
    });

    socket.on('record_solo_event', async ({ solvedLen = null, wrongCount = 0 }) => {
        if (!socket.user) return;
        await saveUserStats(socket.user.username, { solvedLen, wrongCount });
        await emitProfileToUser(socket.user.username);
    });

    socket.on('request_rematch', ({ roomCode, settings }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'FINISHED') return;
        room.rematchRequestedBy = socket.user.username;
        if (settings) {
            const safeMode = ['classic', 'shared', 'tournament'].includes(settings.gameMode) ? settings.gameMode : room.gameMode;
            const safeLenMode = settings.wordLengthMode === 'mix' ? 'mix' : ([4, 5, 6, 7].includes(Number(settings.wordLengthMode)) ? Number(settings.wordLengthMode) : 5);
            const safeRounds = safeMode === 'tournament' ? 20 : ([4, 6, 8].includes(Number(settings.totalRounds)) ? Number(settings.totalRounds) : 6);
            room.rematchSettings = { gameMode: safeMode, wordLengthMode: safeLenMode, totalRounds: safeRounds };
        }
        emitRoomState(room);
    });

    socket.on('respond_rematch', ({ roomCode, accept }) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'FINISHED') return;
        if (!accept) {
            room.rematchRequestedBy = null;
            room.rematchSettings = null;
            io.to(room.roomCode).emit('rematch_declined', `${socket.user.username} rövanş isteğini reddetti.`);
            emitRoomState(room);
            return;
        }

        if (room.rematchSettings) {
            room.gameMode = room.rematchSettings.gameMode;
            room.wordLengthMode = room.rematchSettings.wordLengthMode;
            room.totalRounds = room.rematchSettings.totalRounds;
        }
        room.roundsPlayed = 0;
        room.playedWords = [];
        room.rematchRequestedBy = null;
        room.rematchSettings = null;
        room.winnerUsername = null;
        room.players.forEach(p => {
            p.matchScore = 0;
            p.stage1Solved = 0;
        });
        startNewRound(room);
    });

    function handleLeave(notifyOpponent = true) {
        const code = socketToRoom.get(socket.id);
        if (!code) return;
        const room = rooms.get(code);
        socketToRoom.delete(socket.id);
        socket.leave(code);
        if (!room) return;

        clearRoomTimer(room);
        if (notifyOpponent) {
            socket.to(code).emit('opponent_left', `${socket.user.username} odadan ayrıldı.`);
        }
        for (const p of room.players) {
            if (p.socketId !== socket.id) {
                socketToRoom.delete(p.socketId);
            }
        }
        rooms.delete(code);
    }

    socket.on('leave_room', () => handleLeave(true));
    socket.on('disconnect', () => handleLeave(true));
});

// ============================================================================
// SUNUCUYU BAŞLAT
// ============================================================================
async function startServer() {
    if (MONGO_URI) {
        try {
            await mongoose.connect(MONGO_URI);
            mongoConnected = true;
            console.log('✅ MongoDB bağlantısı başarılı.');
        } catch (err) {
            console.error('⚠️ MongoDB bağlantı hatası, yerel users.json kullanılacak:', err.message);
        }
    } else {
        console.log('ℹ️ MONGO_URI tanımlı değil, yerel users.json kullanılacak.');
    }

    loadExtendedDictionary();

    server.listen(PORT, () => {
        console.log(`🚀 Kelime Kapışması sunucusu ${PORT} portunda çalışıyor.`);
    });
}

startServer();