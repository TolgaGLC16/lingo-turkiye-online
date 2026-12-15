const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*' }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'lingo_turkiye_gizli_anahtar_2026';
const MONGODB_URI = process.env.MONGODB_URI || '';

/**
 * ============================================================================
 * 1. VERİTABANI BAĞLANTISI VE KULLANICI MODELİ (MongoDB + Yerel Yedek Hafıza)
 * ============================================================================
 */
let useMongo = false;
const memoryUsers = new Map(); // MONGODB_URI verilmezse yerel testlerde yedek olarak çalışır

const userSchema = new mongoose.Schema({
    username: { type: String, required: true },
    usernameLower: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true },
    totalScore: { type: Number, default: 0 },
    wins: { type: Number, default: 0 },
    gamesPlayed: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now }
});

const UserModel = mongoose.model('User', userSchema);

async function initDatabase() {
    if (!MONGODB_URI) {
        console.log('⚠️ UYARI: MONGODB_URI tanımlı değil. Geçici hafıza modu aktif (Render yayını için MONGODB_URI ekleyin).');
        return;
    }
    try {
        await mongoose.connect(MONGODB_URI);
        useMongo = true;
        console.log('✅ MongoDB Atlas veritabanına başarıyla bağlanıldı!');
    } catch (err) {
        console.error('❌ MongoDB bağlantı hatası:', err.message);
        console.log('⚠️ Geçici hafıza moduna geçildi.');
    }
}

async function findUserByUsername(username) {
    const lower = username.trim().toLowerCase();
    if (useMongo) {
        return await UserModel.findOne({ usernameLower: lower });
    }
    return memoryUsers.get(lower) || null;
}

async function createUserRecord(username, passwordHash) {
    const cleanName = username.trim();
    const lower = cleanName.toLowerCase();
    if (useMongo) {
        const doc = new UserModel({
            username: cleanName,
            usernameLower: lower,
            passwordHash,
            totalScore: 0,
            wins: 0,
            gamesPlayed: 0
        });
        await doc.save();
        return doc;
    }
    const obj = {
        _id: 'mem_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        username: cleanName,
        usernameLower: lower,
        passwordHash,
        totalScore: 0,
        wins: 0,
        gamesPlayed: 0
    };
    memoryUsers.set(lower, obj);
    return obj;
}

async function updateUserMatchStats(username, earnedScore, isWinner) {
    const lower = username.trim().toLowerCase();
    if (useMongo) {
        const updated = await UserModel.findOneAndUpdate(
            { usernameLower: lower },
            {
                $inc: {
                    totalScore: earnedScore,
                    wins: isWinner ? 1 : 0,
                    gamesPlayed: 1
                }
            },
            { new: true }
        );
        return updated;
    }
    const user = memoryUsers.get(lower);
    if (user) {
        user.totalScore += earnedScore;
        if (isWinner) user.wins += 1;
        user.gamesPlayed += 1;
    }
    return user;
}

/**
 * ============================================================================
 * 2. KULLANICI KAYIT & GİRİŞ API UÇLARI
 * ============================================================================
 */
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ error: 'Kullanıcı adı ve şifre zorunludur.' });
        }
        const trimmed = username.trim();
        if (trimmed.length < 3 || trimmed.length > 16) {
            return res.status(400).json({ error: 'Kullanıcı adı 3 ile 16 karakter arasında olmalıdır.' });
        }
        if (!/^[a-zA-ZçÇğĞıİöÖşŞüÜ0-9_]+$/.test(trimmed)) {
            return res.status(400).json({ error: 'Kullanıcı adında sadece harf, rakam ve alt çizgi (_) kullanılabilir.' });
        }
        if (password.length < 4) {
            return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
        }

        const existing = await findUserByUsername(trimmed);
        if (existing) {
            return res.status(409).json({ error: 'Bu kullanıcı adı zaten alınmış, başka bir ad seçin.' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const newUser = await createUserRecord(trimmed, passwordHash);

        const token = jwt.sign(
            { id: String(newUser._id), username: newUser.username },
            JWT_SECRET,
            { expiresIn: '30d' }
        );

        res.json({
            token,
            user: {
                username: newUser.username,
                totalScore: newUser.totalScore,
                wins: newUser.wins,
                gamesPlayed: newUser.gamesPlayed
            }
        });
    } catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ error: 'Kayıt sırasında sunucu hatası oluştu.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ error: 'Kullanıcı adı ve şifre giriniz.' });
        }

        const user = await findUserByUsername(username);
        if (!user) {
            return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
        }

        const isMatch = await bcrypt.compare(password, user.passwordHash);
        if (!isMatch) {
            return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
        }

        const token = jwt.sign(
            { id: String(user._id), username: user.username },
            JWT_SECRET,
            { expiresIn: '30d' }
        );

        res.json({
            token,
            user: {
                username: user.username,
                totalScore: user.totalScore,
                wins: user.wins,
                gamesPlayed: user.gamesPlayed
            }
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Giriş sırasında sunucu hatası oluştu.' });
    }
});

app.get('/api/me', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
        if (!token) return res.status(401).json({ error: 'Oturum bulunamadı.' });

        const decoded = jwt.verify(token, JWT_SECRET);
        const user = await findUserByUsername(decoded.username);
        if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        res.json({
            user: {
                username: user.username,
                totalScore: user.totalScore,
                wins: user.wins,
                gamesPlayed: user.gamesPlayed
            }
        });
    } catch (err) {
        res.status(401).json({ error: 'Geçersiz veya süresi dolmuş oturum.' });
    }
});

/**
 * ============================================================================
 * 3. GÜNLÜK YAYGIN TÜRKÇE KELİME HAVUZU VE SÖZLÜK DOĞRULAMA MOTORU
 * ============================================================================
 */
function toTurkishUpper(str) {
    return str
        .trim()
        .replace(/i/g, 'İ')
        .replace(/ı/g, 'I')
        .toLocaleUpperCase('tr-TR');
}

const TR_REGEX = /^[ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ]+$/;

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
        "PLAN", "PLAJ", "PLAK", "POST", "PUAN", "PUMA", "PUSU", "PÜRE", "RAFT", "RAKI",
        "RAST", "RAZI", "REİS", "RENK", "RİCA", "RİSK", "ROKA", "ROTA", "RULO", "RÜYA",
        "SAAT", "SADE", "SAHA", "SALI", "SARA", "SARI", "SAYA", "SAYI", "SEDA", "SEFA",
        "SEMA", "SEMT", "SENE", "SERA", "SERİ", "SERT", "SIRA", "SIVA", "SIVI", "SIZI",
        "SİTE", "SKOR", "SOBA", "SODA", "SOFA", "SORU", "SOYA", "SPOR", "STOK", "SULU",
        "SÜRE", "SÜRÜ", "ŞAİR", "ŞAKA", "ŞANS", "ŞARJ", "ŞARK", "ŞART", "ŞATO", "ŞİFA",
        "ŞİİR", "ŞİKE", "ŞİŞE", "ŞORT", "ŞUBE", "TABU", "TAHT", "TAKI", "TANE", "TARZ",
        "TASA", "TAVA", "TAZE", "TEPE", "TERS", "TEST", "TİRE", "TOKA", "TÖRE", "TREN",
        "TURP", "TÜRK", "UÇAK", "UÇUŞ", "UFAK", "UĞUR", "ULUS", "UMUT", "USTA", "USUL",
        "UYDU", "UYKU", "UYUM", "UYUZ", "UZAK", "UZAY", "UZUN", "ÜÇÜZ", "ÜLKE", "ÜLKÜ",
        "ÜMİT", "ÜNLÜ", "ÜRÜN", "ÜVEY", "ÜZÜM", "VADE", "VADİ", "VAKA", "VALE", "VALİ",
        "VANA", "VAZO", "VEDA", "VEFA", "VELİ", "VERİ", "VİDA", "VİNÇ", "VİZE", "YAKA",
        "YALI", "YAMA", "YAPI", "YARA", "YARI", "YASA", "YAŞA", "YAYA", "YAZI", "YEDİ",
        "YENİ", "YURT", "YUVA", "YÜCE", "ZAAF", "ZAYI", "ZEKA", "ZEKİ", "ZEVK", "ZIRH",
        "ZİRA"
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
        "ZÜMRE", "ZÜPPE"
    ],
    6: [
        "ABAJUR", "ABARTI", "ABLUKA", "ACAYİP", "ACENTE", "AÇIKÇA", "AÇILIM", "AÇILIŞ",
        "AÇILMA", "ADALET", "ADAMAK", "ADAPTE", "ADLİYE", "AFACAN", "AFRİKA", "AĞLAMA",
        "AHİRET", "AJANDA", "AKARSU", "AKASYA", "AKBABA", "AKILCI", "AKILLI", "AKINTI",
        "AKRABA", "AKSİNE", "AKTÜEL", "ALACAK", "ALAMET", "ALAŞIM", "ALAYCI", "ALBİNO",
        "ALERJİ", "ALIMLI", "ALINMA", "ALIŞIK", "ALIŞMA", "ALTMIŞ", "AMATÖR", "AMAZON",
        "AMİRAL", "ANALİZ", "ANALOG", "ANANAS", "ANARŞİ", "ANASON", "ANİDEN", "ANKARA",
        "ANLAMA", "ANLATI", "ANONİM", "ANTİKA", "ARALIK", "ARAYIŞ", "ARBEDE", "ARINMA",
        "ARITMA", "ARKADA", "ARMONİ", "ARTİST", "ARTVİN", "ASALAK", "ASALET", "ASAYİŞ",
        "ASFALT", "ASKERİ", "ASKIDA", "AŞİRET", "ATALET", "ATASÖZ", "ATELYE", "ATEŞLİ",
        "ATILIM", "ATMACA", "ATOMİK", "AVRUPA", "AVUKAT", "AVUNTU", "AYAKLI", "AYAKTA",
        "AYARLI", "AYBAŞI", "AYIRMA", "AYKIRI", "AYNALI", "AYNISI", "AYRICA", "AZALMA",
        "AZAMET", "AZİMLİ", "BABACA", "BADANA", "BAĞNAZ", "BAHANE", "BAKICI", "BAKİRE",
        "BALAYI", "BALÇIK", "BALDIR", "BALDIZ", "BALGAM", "BALİNA", "BALKON", "BALSAM",
        "BANDAJ", "BANKER", "BARAKA", "BARBAR", "BARBUN", "BARDAK", "BARMEN", "BASINÇ",
        "BASKIN", "BASKÜL", "BASTON", "BAŞARI", "BAŞBUĞ", "BAŞKAN", "BAŞLIK", "BAŞROL",
        "BAŞTAN", "BATILI", "BATTAL", "BAYGIN", "BAYKUŞ", "BAYRAK", "BAYTAR", "BEDAVA",
        "BEĞENİ", "BELALI", "BELLEK", "BENZER", "BENZİN", "BERBAT", "BERDUŞ", "BESİCİ",
        "BEŞERİ", "BEŞGEN", "BEYGİR", "BEYLİK", "BEZEME", "BEZGİN", "BİÇARE", "BİENAL",
        "BİFTEK", "BİKİNİ", "BİLGİÇ", "BİLGİN", "BİLİNÇ", "BİLLUR", "BİNİCİ", "BİRÇOK",
        "BİRDEN", "BİRLİK", "BİSTRO", "BİTKİN", "BİTLİS", "BLOKAJ", "BODRUM", "BOĞMAK",
        "BOĞUCU", "BOLERO", "BOLLUK", "BOMBOŞ", "BONBON", "BONCUK", "BONKÖR", "BORÇLU",
        "BORDRO", "BOŞLUK", "BOYACI", "BOYALI", "BOYAMA", "BOYLAM", "BOYNUZ", "BOZAYI",
        "BOZGUN", "BOZKIR", "BOZMAK", "BRANDA", "BRİKET", "BROKER", "BROŞÜR", "BUDALA",
        "BUDİST", "BUĞULU", "BUHRAN", "BULGAR", "BULGUR", "BULVAR", "BURADA", "BURASI",
        "BURAYA", "BURÇAK", "BURSLU", "BUZLUK", "BÜLBÜL", "BÜLTEN", "BÜYÜCÜ", "BÜYÜLÜ",
        "CAMBAZ", "CAMLIK", "CAMSIZ", "CANDAN", "CARİYE", "CAZİBE", "CEMAAT", "CENNET",
        "CERRAH", "CETVEL", "CEYLAN", "CEZALI", "CİDDEN", "CİLALI", "CİVCİV", "COŞKUN",
        "COŞMAK", "CUMHUR", "CÜMBÜŞ", "ÇAKMAK", "ÇAMLIK", "ÇAPKIN", "ÇAPRAZ", "ÇARDAK",
        "ÇARPIK", "ÇARPIM", "ÇARPMA", "ÇARŞAF", "ÇATLAK", "ÇAVDAR", "ÇAYLAK", "ÇEKİCİ",
        "ÇEKYAT", "ÇELENK", "ÇENGEL", "ÇENTİK", "ÇERKEZ", "ÇETELE", "ÇEVİRİ", "ÇEVRİM",
        "ÇIĞLIK", "ÇIKMAZ", "ÇILGIN", "ÇİFTÇİ", "ÇİĞDEM", "ÇİRKİN", "ÇOKGEN", "ÇOKLUK",
        "ÇÖPLÜK", "ÇÜRÜME", "DAKİKA", "DALGIN", "DANSÇI", "DANSÖZ", "DARGIN", "DAVACI",
        "DAVALI", "DAZLAK", "DEFİLE", "DEFİNE", "DEHŞET", "DEKONT", "DELİCE", "DEMODE",
        "DENEME", "DEPREM", "DERGAH", "DERHAL", "DERMAN", "DERNEK", "DERTLİ", "DERVİŞ",
        "DESTAN", "DESTEK", "DESTUR", "DEŞARJ", "DEVASA", "DEVRAN", "DEVRİK", "DEVRİM",
        "DIŞARI", "DİKİLİ", "DİKKAT", "DİLBER", "DİLSİZ", "DİNAMO", "DİNDAR", "DİNGİN",
        "DİPNOT", "DİREKT", "DİRENÇ", "DİRSEK", "DİSKET", "DİŞLİK", "DİVANE", "DİZAYN",
        "DİZGİN", "DOÇENT", "DOKSAN", "DOKTOR", "DOKUMA", "DOLAMA", "DOLGUN", "DOLMUŞ",
        "DOMİNO", "DOSTÇA", "DOYMAK", "DOYGUN", "DÖŞEME", "DURGUN", "DURMAK", "DUYURU",
        "DÜELLO", "DÜKKAN", "DÜMDÜZ", "DÜRÜST", "DÜŞKÜN", "DÜŞMAN", "DÜZENE", "DÜZİNE",
        "DÜZLÜK", "EBABİL", "ECZACI", "ECZANE", "EDİRNE", "EFSANE", "EGEMEN", "EGOİST",
        "EĞİLİM", "EĞİTİM", "EKLEME", "EKSPER", "EKSTRA", "ELAZIĞ", "ELBİSE", "ELEMAN",
        "ELMALI", "ELVEDA", "EMANET", "EMEKLİ", "EMPATİ", "ENDEKS", "ENDİŞE", "ENERJİ",
        "ENGEBE", "ENİŞTE", "ERİMEK", "ERİŞTE", "ERTESİ", "ESARET", "ESASEN", "ESASLI",
        "ESİNTİ", "ESKİCİ", "ESNEME", "EŞKİYA", "ETEKLİ", "ETKİLİ", "EZİYET", "FAKTÖR",
        "FANİLA", "FARKLI", "FATİHA", "FATURA", "FAYANS", "FELAKET", "FERMAN", "FIRSAT",
        "FİLTRE", "FİNANS", "FİNCAN", "FİRARİ", "FİRUZE", "FİSTAN", "FİYAKA", "FLANEL",
        "FORMAT", "FORMÜL", "FORVET", "FOSFOR", "FRİKİK", "FUKARA", "FUTBOL", "GAFLET",
        "GALERİ", "GALİBA", "GARSON", "GAYRET", "GAZETE", "GAZİNO", "GEÇMİŞ", "GEMİCİ",
        "GERÇEK", "GERDAN", "GERGİN", "GERİCİ", "GEVŞEK", "GEZGİN", "GEZİCİ", "GİRDAP",
        "GLİKOZ", "GLOBAL", "GOFRET", "GÖÇEBE", "GÖÇMEN", "GÖMÜLÜ", "GÖNDER", "GÖRSEL",
        "GÖRÜCÜ", "GÖZLÜK", "GRAFİK", "GRAMER", "GRANİT", "GRAVÜR", "GURBET", "GÜÇLÜK",
        "GÜÇSÜZ", "GÜLÜNÇ", "GÜMRÜK", "GÜNCEL", "GÜNDEM", "GÜNDÜZ", "GÜNLÜK", "HADİSE",
        "HAFIZA", "HAFİYE", "HAKİKİ", "HAKSIZ", "HALİFE", "HALTER", "HAMİLE", "HANÇER",
        "HANTAL", "HARABE", "HARİCİ", "HARİKA", "HARİTA", "HARMAN", "HASRET", "HASSAS",
        "HAŞARI", "HAŞERE", "HAŞHAŞ", "HATALI", "HATIRA", "HATTAT", "HAVALE", "HAYDUT",
        "HAYLAZ", "HAYRAN", "HAYRET", "HAYVAN", "HAZİNE", "HEDİYE", "HENDEK", "HERKES",
        "HEYKEL", "HIRÇIN", "HIRSIZ", "HIRSLI", "HIRVAT", "HİBRİT", "HİCRET", "HİÇBİR",
        "HİJYEN", "HİKAYE", "HİKMET", "HİLELİ", "HİMAYE", "HİNTÇE", "HİPNOZ", "HİZMET",
        "HORMON", "HORTUM", "HOŞNUT", "HOYRAT", "HUKUKİ", "HURAFE", "HUYSUZ", "HÜRMET",
        "HÜSRAN", "ILIMLI", "ISINMA", "IZGARA", "İBADET", "İBARET", "İBİBİK", "İCAZET",
        "İÇECEK", "İÇERİK", "İÇGÜDÜ", "İÇİNDE", "İDARECİ", "İDARİ", "İĞRENÇ", "İHANET",
        "İHTİVA", "İKİLEM", "İKİNCİ", "İLAÇLI", "İLETİM", "İLGİLİ", "İLGİNÇ", "İLİŞKİ",
        "İLLAKİ", "İMALAT", "İMANLI", "İMZALI", "İNANIŞ", "İNANMA", "İNATÇI", "İNAYET",
        "İNCELİ", "İNEKLİ", "İNSANİ", "İNŞAAT", "İNTİBA", "İPOTEK", "İRONİK", "İSİMLİ",
        "İSKELE", "İSLAMİ", "İSTEME", "İSTİFA", "İSTİLA", "İŞARET", "İŞİTME", "İŞLEME",
        "İTİBAR", "İTİFAK", "İTİMAT", "İTİRAF", "İTİRAZ", "İYİLİK", "İZAHAT", "İZİNLİ",
        "JÜBİLE", "KABİNE", "KABİLE", "KADİFE", "KAFİLE", "KAFİYE", "KALICI", "KALİTE",
        "KALKAN", "KALLEŞ", "KALORİ", "KALPAK", "KAMARA", "KAMERA", "KANAAT", "KANAMA",
        "KANDİL", "KANGAL", "KANSER", "KANSIZ", "KANTAR", "KANTİN", "KANUNİ", "KAOTİK",
        "KAPALI", "KAPAMA", "KAPARO", "KAPICI", "KAPLAN", "KAPSAM", "KAPSÜL", "KAPTAN",
        "KARACA", "KARATE", "KARBON", "KARDEŞ", "KARELİ", "KARPUZ", "KARŞIT", "KARTAL",
        "KARTON", "KARTUŞ", "KASABA", "KASKET", "KASNAK", "KASVET", "KAŞKOL", "KATMAN",
        "KATMER", "KATRAN", "KAUÇUK", "KAVRAM", "KAVRUK", "KAYGAN", "KAYISI", "KAYMAK",
        "KAYNAK", "KAYNAR", "KAZANÇ", "KEKEME", "KEKLİK", "KELİME", "KEPENK", "KERATA",
        "KERPİÇ", "KERTİK", "KESİCİ", "KESKİN", "KEŞKEK", "KEZZAP", "KIBRIS", "KILCAL",
        "KILÇIK", "KINALI", "KINAMA", "KIRACI", "KIRBAÇ", "KIRGIN", "KIRICI", "KIRSAL",
        "KISACA", "KISMET", "KISRAK", "KIŞLIK", "KITLIK", "KIVANÇ", "KIVRAK", "KIVRIM",
        "KIYICI", "KIYMET", "KIZGIN", "KİBRİT", "KİMYON", "KİNAYE", "KİNDAR", "KLASİK",
        "KLASÖR", "KLAVYE", "KLİNİK", "KOBALT", "KOLERA", "KOLTUK", "KOMEDİ", "KOMİTE",
        "KOMPLE", "KOMPLO", "KONFOR", "KONGRE", "KONSER", "KONSOL", "KONTAK", "KONTES",
        "KONTÖR", "KONVOY", "KORKAK", "KORKMA", "KORNİŞ", "KORONA", "KORUCU", "KORUMA",
        "KORVET", "KOSTÜM", "KOVBOY", "KOZMİK", "KÖSTEK", "KÖŞELİ", "KRAVAT", "KRİPTO",
        "KRİTER", "KRİTİK", "KRONİK", "KUDRET", "KULLUK", "KULÜBE", "KUMRAL", "KUMSAL",
        "KUNDAK", "KURBAN", "KURNAZ", "KURUCU", "KURULU", "KURUMA", "KUSMAK", "KUŞLUK",
        "KUTSAL", "KUVVET", "KUYRUK", "KÜKÜRT", "KÜLLÜK", "KÜLTÜR", "KÜNEFE", "KÜPELİ",
        "KÜRTAJ", "KÜSKÜN", "KÜSTAH", "LAHANA", "LASTİK", "LATİFE", "LAVABO", "LEKELİ",
        "LEOPAR", "LEYLAK", "LEYLEK", "LEZZET", "LÜKSÜZ", "MACERA", "MAĞARA", "MAĞAZA",
        "MAĞDUR", "MAĞLUP", "MAĞRUR", "MAHKUM", "MAHLUK", "MAHMUR", "MAHSUL", "MAHSUR",
        "MAHSUS", "MAKALE", "MAKARA", "MAKBUZ", "MAKİNE", "MAKYAJ", "MALİYE", "MANEVİ",
        "MANKEN", "MANTIK", "MARKET", "MASRAF", "MATBAA", "MATKAP", "MAYMUN", "MAZHAR",
        "MAZLUM", "MECBUR", "MECLİS", "MECNUN", "MECZUP", "MEDENİ", "MEHTAP", "MEKTUP",
        "MELODİ", "MELTEM", "MEMNUN", "MENDİL", "MENZİL", "MERCEK", "MERCAN", "MERKEZ",
        "MERMER", "MERSİN", "MESAFE", "MESELE", "MESLEK", "MEŞALE", "MEŞGUL", "MEŞHUR",
        "METEOR", "MEVCUT", "MEVLİT", "MEVSİM", "MEYDAN", "MEZHEP", "MİLYAR", "MİLYON",
        "MİMARİ", "MİNARE", "MİNDER", "MİSKET", "MİSYON", "MİTİNG", "MİZAHİ", "MODERN",
        "MORLUK", "MOTİVE", "MOZAİK", "MUCİZE", "MUHTAR", "MUSLUK", "MUTFAK", "MÜMKÜN",
        "MÜSAİT", "MÜSLİM", "NAFAKA", "NAKAVT", "NAMZET", "NANKÖR", "NEFRET", "NEKTAR",
        "NEREDE", "NERESİ", "NEREYE", "NEŞELİ", "NETİCE", "NORMAL", "NUMARA", "NUMUNE",
        "ODACIK", "ODUNCU", "OLAĞAN", "OLANAK", "OLUMLU", "OLUŞUM", "OMURGA", "ONARIM",
        "ONAYLI", "ONURLU", "ORDULU", "ORTACA", "OTOBÜS", "OTOGAR", "OTOMAT", "OYLAMA",
        "OYNAMA", "OYUNCU", "ÖDEMEK", "ÖDENEK", "ÖDEVLİ", "ÖDÜLLÜ", "ÖFKELİ", "ÖLÇMEK",
        "ÖLÇÜLÜ", "ÖLÜMLÜ", "ÖNEMLİ", "ÖNERGE", "ÖNERME", "ÖNLEME", "ÖRTÜLÜ", "ÖZENLİ",
        "ÖZETLE", "PAHALI", "PANCAR", "PANJUR", "PARFÜM", "PARLAK", "PARMAK", "PAROLA",
        "PARSEL", "PASPAS", "PATİKA", "PATLAK", "PATRON", "PEÇETE", "PEKMEZ", "PERÇEM",
        "PERGEL", "PETROL", "PEYNİR", "PIRASA", "PİJAMA", "PİKNİK", "PİSLİK", "PİŞKİN",
        "PİŞMAN", "PİYANO", "PİYASA", "PLANLI", "POĞAÇA", "POLİÇE", "PORTRE", "PRATİK",
        "PRENSİ", "PUSULA", "PÜSKÜL", "RAĞBET", "RAĞMEN", "REÇETE", "REHBER", "REKLAM",
        "RENKLİ", "RESSAM", "REZERV", "RİSKLİ", "RUHSAT", "RÜZGAR", "SAADET", "SAATÇİ",
        "SADAKA", "SADECE", "SAĞLAM", "SAĞLIK", "SAHİBİ", "SAHİCİ", "SALATA", "SALGIN",
        "SALİSE", "SALKIM", "SAMİMİ", "SANAYİ", "SANDAL", "SANDIK", "SANİYE", "SANSÜR",
        "SARHOŞ", "SATICI", "SAYDAM", "SAYGIN", "SAYILI", "SEÇİCİ", "SEÇKİN", "SEKTÖR",
        "SEMBOL", "SERVET", "SERVİS", "SESSİZ", "SEVİNÇ", "SEVİYE", "SEZGİN", "SIKICI",
        "SİGARA", "SİNEMA", "SİNYAL", "SİSTEM", "SİYASİ", "SOHBET", "SOLGUN", "SONSUZ",
        "SOSYAL", "SÖYLEM", "SPİKER", "SPORCU", "STATİK", "STÜDYO", "SULTAN", "SUNUCU",
        "SUSKUN", "SUSMAK", "SÜLALE", "SÜMBÜL", "SÜNGER", "SÜNNET", "SÜRÜCÜ", "SÜTLAÇ",
        "SÜVARİ", "SÜZGEÇ", "ŞAHSEN", "ŞAKACI", "ŞALGAM", "ŞALVAR", "ŞANSLI", "ŞEBNEM",
        "ŞEFAAT", "ŞEFFAF", "ŞELALE", "ŞENLİK", "ŞEVKAT", "ŞEYTAN", "ŞIKLIK", "ŞİFALI",
        "ŞİMŞEK", "ŞİRKET", "ŞİŞMAN", "ŞÖMİNE", "ŞÜKRAN", "TABAKA", "TABELA", "TABİAT",
        "TABLET", "TABURE", "TAHMİN", "TAHRİP", "TAHSİL", "TAKLİT", "TAKSİM", "TAKSİT",
        "TAKTİK", "TAKVİM", "TALEBE", "TANIMA", "TANZİM", "TARAMA", "TARÇIN", "TARİFE",
        "TARİHİ", "TASLAK", "TAŞIMA", "TAŞKIN", "TATBİK", "TATMİN", "TAVŞAN", "TAYFUN",
        "TEBRİK", "TEDAVİ", "TEDBİR", "TEKLİF", "TEKNİK", "TEKRAR", "TEMBEL", "TEMBİH",
        "TEMSİL", "TENEKE", "TERAZİ", "TERLİK", "TERMOS", "TERTİP", "TESLİM", "TEŞHİS",
        "TEŞVİK", "TEZGAH", "TIRNAK", "TİCARİ", "TİMSAH", "TOPLAM", "TOPLUM", "TOPRAK",
        "TORPİL", "TRAFİK", "TRİBÜN", "TURİST", "TURİZM", "TUTKUN", "TUTSAK", "TUTUCU",
        "TÜCCAR", "TÜRBAN", "TÜRKÇE", "UÇURMA", "UÇURUM", "ULAŞIM", "ULUSAL", "UNUTMA",
        "USTACA", "UTANMA", "UYANIK", "UYANMA", "UYARMA", "UYUMAK", "UYUMLU", "UZAMAK",
        "UZATMA", "UZAYLI", "UZUNCA", "ÜÇÜNCÜ", "ÜFLEME", "ÜREMEK", "ÜRETİM", "ÜRKMEK",
        "ÜŞÜMEK", "ÜZÜLME", "ÜZÜNTÜ", "VAHŞET", "VAMPİR", "VARLIK", "VASITA", "VAZİFE",
        "VESİLE", "VİCDAN", "VİDALI", "VİTRİN", "VİYOLA", "VOLKAN", "VURGUN", "YAHUDİ",
        "YALNIZ", "YAMALI", "YANGIN", "YANLIŞ", "YAPILI", "YAPRAK", "YARALI", "YARDIM",
        "YASTIK", "YAŞAMA", "YAYGIN", "YAZICI", "YAZLIK", "YEGANE", "YELKEN", "YENİCE",
        "YETERİ", "YIKAMA", "YILDIZ", "YILLIK", "YOĞURT", "YOKLUK", "YOKSUL", "YOLSUZ",
        "YORGAN", "YORGUN", "YORUCU", "YÜKLEM", "YÜKSEK", "YÜRÜME", "YÜZÜCÜ", "YÜZYIL",
        "ZABITA", "ZAHMET", "ZAMANE", "ZANAAT", "ZENGİN", "ZEYTİN", "ZİNCİR", "ZİNDAN",
        "ZORLUK", "ZÜMRÜT", "ZÜRAFA"
    ]
};

const TARGET_POOLS = { 4: [], 5: [], 6: [] };
const VALID_DICTIONARY = { 4: new Set(), 5: new Set(), 6: new Set() };

function addWordsToDictionary(wordsArray, isTargetEligible = true) {
    for (const raw of wordsArray) {
        const w = toTurkishUpper(raw);
        const len = w.length;
        if (len >= 4 && len <= 6 && TR_REGEX.test(w)) {
            if (!VALID_DICTIONARY[len].has(w)) {
                VALID_DICTIONARY[len].add(w);
                if (isTargetEligible) {
                    TARGET_POOLS[len].push(w);
                }
            }
        }
    }
}

[4, 5, 6].forEach(len => addWordsToDictionary(CURATED_WORDS[len], true));

// Arka planda geniş TDK doğrulama listesini yükle (yalnızca tahmin geçerliliği için)
async function loadExtendedDictionary() {
    const urls = [
        'https://raw.githubusercontent.com/mertemin/turkish-word-list/master/words.txt',
        'https://raw.githubusercontent.com/ncarkaci/TDKDictionaryCrawler/master/ortak_kelimeler.txt'
    ];
    for (const url of urls) {
        try {
            const res = await fetch(url);
            if (res.ok) {
                const text = await res.text();
                const lines = text.split(/\r?\n/).filter(l => l.length >= 4 && l.length <= 6 && !l.includes(' '));
                if (lines.length > 500) {
                    addWordsToDictionary(lines, false);
                    console.log(`📚 Ek Türkçe sözlük doğrulama kelimeleri yüklendi (${lines.length} satır).`);
                    return;
                }
            }
        } catch (e) {}
    }
}

const STEP_PRIZES = { 4: 1000, 5: 2000, 6: 3500 };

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
        if (result[i] !== 'correct') {
            const ch = guessChars[i];
            if (freq[ch] && freq[ch] > 0) {
                result[i] = 'present';
                freq[ch]--;
            }
        }
    }
    return result;
}

/**
 * ============================================================================
 * 4. SOCKET.IO CANLI MULTIPLAYER ODA VE KELİME ÇALMA (STEAL) MOTORU
 * ============================================================================
 */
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

// İstemcilere gönderilecek güvenli oda verisi (GİZLİ KELİME ASLA GÖNDERİLMEZ!)
function sanitizeRoomForClient(room) {
    return {
        roomCode: room.roomCode,
        status: room.status, // 'WAITING' | 'PLAYING' | 'REVEAL' | 'FINISHED'
        wordLengthMode: room.wordLengthMode,
        totalRounds: room.totalRounds,
        roundsPlayed: room.roundsPlayed,
        wordLength: room.wordLength,
        activePlayerIndex: room.activePlayerIndex,
        isSteal: room.isSteal,
        turnTimeLeft: room.turnTimeLeft,
        guesses: room.guesses,
        knownCorrect: room.knownCorrect,
        bannerMsg: room.bannerMsg,
        revealedWord: room.status === 'REVEAL' ? room.secretWord : null,
        winnerUsername: room.winnerUsername || null,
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

function startTurn(room, playerIndex, isSteal = false, customBanner = '') {
    clearRoomTimer(room);

    if (!isSteal) {
        if (room.roundsPlayed >= room.totalRounds) {
            finishMatch(room);
            return;
        }

        let len = Number(room.wordLengthMode);
        if (room.wordLengthMode === 'mix') {
            const opts = [4, 5, 6];
            len = opts[Math.floor(Math.random() * opts.length)];
        }

        room.wordLength = len;
        room.secretWord = pickWordForRoom(room, len);
        room.guesses = [];
        room.knownCorrect = new Array(len).fill(null);
        room.knownCorrect[0] = room.secretWord[0];
        room.activePlayerIndex = playerIndex;
        room.isSteal = false;
        room.turnTimeLeft = 45;
        room.status = 'PLAYING';
        room.bannerMsg = customBanner || `${room.players[playerIndex].username} OYNUYOR (${len} HARF)`;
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
    room.status = 'REVEAL';
    room.bannerMsg = bannerMsg;
    broadcastRoomState(room);

    setTimeout(() => {
        if (!rooms.has(room.roomCode)) return;
        room.roundsPlayed += 1;
        if (room.roundsPlayed >= room.totalRounds) {
            finishMatch(room);
        } else {
            const nextNormalPlayerIndex = room.roundsPlayed % 2;
            startTurn(room, nextNormalPlayerIndex, false);
        }
    }, 3200);
}

async function finishMatch(room) {
    clearRoomTimer(room);
    room.status = 'FINISHED';

    const p1 = room.players[0];
    const p2 = room.players[1];
    let winnerName = 'BERABERE';

    if (p1 && p2) {
        if (p1.matchScore > p2.matchScore) winnerName = p1.username;
        else if (p2.matchScore > p1.matchScore) winnerName = p2.username;
    }

    room.winnerUsername = winnerName;
    room.bannerMsg = winnerName === 'BERABERE' ? 'MAÇ BERABERE BİTTİ!' : `🏆 KAZANAN: ${winnerName}!`;
    broadcastRoomState(room);

    // Kalıcı kasa ve galibiyet istatistiklerini veritabanına kaydet
    for (const p of room.players) {
        const isWin = winnerName !== 'BERABERE' && p.username === winnerName;
        const updatedUser = await updateUserMatchStats(p.username, p.matchScore, isWin);
        if (updatedUser && p.socketId) {
            io.to(p.socketId).emit('profile_updated', {
                username: updatedUser.username,
                totalScore: updatedUser.totalScore,
                wins: updatedUser.wins,
                gamesPlayed: updatedUser.gamesPlayed
            });
        }
    }
}

io.use((socket, next) => {
    try {
        const token = socket.handshake.auth && socket.handshake.auth.token;
        if (!token) return next(new Error('Yetkisiz bağlantı'));
        const decoded = jwt.verify(token, JWT_SECRET);
        socket.user = { id: decoded.id, username: decoded.username };
        next();
    } catch (err) {
        next(new Error('Geçersiz oturum anahtarı'));
    }
});

io.on('connection', (socket) => {
    const username = socket.user.username;

    // 1. ODA KUR (6 Haneli Rastgele Oda Kodu)
    socket.on('create_room', ({ wordLengthMode = '5', totalRounds = 6 } = {}) => {
        const roomCode = generateRoomCode();
        const validRounds = [4, 6, 8].includes(Number(totalRounds)) ? Number(totalRounds) : 6;
        const validMode = ['4', '5', '6', 'mix'].includes(String(wordLengthMode)) ? String(wordLengthMode) : '5';

        const room = {
            roomCode,
            status: 'WAITING',
            wordLengthMode: validMode,
            totalRounds: validRounds,
            roundsPlayed: 0,
            wordLength: 5,
            secretWord: '',
            usedWords: new Set(),
            activePlayerIndex: 0,
            isSteal: false,
            turnTimeLeft: 45,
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

    // 2. ODAYA KATIL (6 Haneli Kodu Girerek)
    socket.on('join_room', ({ roomCode } = {}) => {
        const cleanCode = String(roomCode || '').trim();
        const room = rooms.get(cleanCode);

        if (!room) {
            socket.emit('room_error', 'Bu koda sahip aktif bir oda bulunamadı.');
            return;
        }
        if (room.players.length >= 2) {
            socket.emit('room_error', 'Bu oda dolu (en fazla 2 oyuncu katılabilir).');
            return;
        }
        if (room.players[0].username.toLowerCase() === username.toLowerCase()) {
            socket.emit('room_error', 'Kendi kurduğun odaya farklı bir hesapla katılmalısın.');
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

        // İki oyuncu da tamamlandı, yarışmayı başlat!
        startTurn(room, 0, false, `YARIŞMA BAŞLADI! İLK SIRA: ${room.players[0].username}`);
    });

    // 3. TAHMİN GÖNDERME VE ÇALMA (STEAL) KONTROLÜ
    socket.on('submit_guess', ({ roomCode, guess } = {}) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.status !== 'PLAYING') return;

        const activePlayer = room.players[room.activePlayerIndex];
        if (!activePlayer || activePlayer.socketId !== socket.id) return;

        const cleanGuess = toTurkishUpper(String(guess || ''));
        const len = room.wordLength;
        if (cleanGuess.length !== len) return;

        // Sözlük dışı kelime cezası: Satır kırmızı yanar ve sıra çalma hakkıyla rakibe geçer!
        if (!VALID_DICTIONARY[len].has(cleanGuess)) {
            room.guesses.push({
                word: cleanGuess,
                statuses: new Array(len).fill('invalid'),
                by: activePlayer.username
            });

            if (!room.isSteal) {
                const opponentIdx = 1 - room.activePlayerIndex;
                startTurn(
                    room,
                    opponentIdx,
                    true,
                    `🚨 SÖZLÜK DIŞI KELİME! ÇALMA HAKKI: ${room.players[opponentIdx].username}`
                );
            } else {
                resolveRoundAndAdvance(room, false, null, '🚨 SÖZLÜK DIŞI KELİME! ÇALMA BAŞARISIZ!');
            }
            return;
        }

        const statuses = evaluateGuess(cleanGuess, room.secretWord);
        for (let i = 0; i < len; i++) {
            if (statuses[i] === 'correct') {
                room.knownCorrect[i] = cleanGuess[i];
            }
        }

        room.guesses.push({
            word: cleanGuess,
            statuses,
            by: activePlayer.username
        });

        const isWon = statuses.every(s => s === 'correct');
        if (isWon) {
            const prize = STEP_PRIZES[len] || 1500;
            activePlayer.matchScore += prize;
            const msg = room.isSteal
                ? `⚡ ${activePlayer.username} KELİMEYİ ÇALDI! (+${prize.toLocaleString('tr-TR')} ₺)`
                : `🎉 ${activePlayer.username} BİLDİ! (+${prize.toLocaleString('tr-TR')} ₺)`;
            resolveRoundAndAdvance(room, true, activePlayer.username, msg);
            return;
        }

        // Bilemediyse:
        if (room.isSteal) {
            // Rakip tek çalma hakkını da kaçırdı
            resolveRoundAndAdvance(room, false, null, '❌ ÇALMA HAKKI KAÇIRILDI!');
        } else if (room.guesses.length >= 5) {
            // 5 hakkın tamamı doldu -> Rakibe Çalma Hakkı doğar!
            const opponentIdx = 1 - room.activePlayerIndex;
            startTurn(
                room,
                opponentIdx,
                true,
                `⚡ 5 HAK DOLDU! ÇALMA HAKKI: ${room.players[opponentIdx].username}`
            );
        } else {
            // Normal tur devam ediyor
            broadcastRoomState(room);
        }
    });

    // 4. RÖVANŞ (TEKRAR OYNA)
    socket.on('rematch_room', ({ roomCode } = {}) => {
        const room = rooms.get(String(roomCode || '').trim());
        if (!room || room.players.length < 2) return;

        room.roundsPlayed = 0;
        room.winnerUsername = null;
        room.players.forEach(p => { p.matchScore = 0; });
        startTurn(room, 0, false, `🔄 RÖVANŞ BAŞLADI! SIRA: ${room.players[0].username}`);
    });

    // 5. ODADAN AYRILMA / BAĞLANTI KOPMASI
    function handleLeaveRoom() {
        const code = socket.currentRoomCode;
        if (!code) return;
        const room = rooms.get(code);
        socket.leave(code);
        socket.currentRoomCode = null;

        if (!room) return;
        clearRoomTimer(room);
        io.to(code).emit('opponent_left', `${username} odadan ayrıldı.`);
        rooms.delete(code);
    }

    socket.on('leave_room', handleLeaveRoom);
    socket.on('disconnect', handleLeaveRoom);
});

initDatabase().then(() => {
    loadExtendedDictionary();
    server.listen(PORT, () => {
        console.log(`🚀 Lingo Türkiye Online Sunucusu http://localhost:${PORT} adresinde çalışıyor!`);
    });
});