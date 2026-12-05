# Öğrenme rehberi (ocak tatili için)

Bu proje çalışıyor, ama asıl değeri onu **anlatabildiğinde** ortaya çıkar. Bu rehber, kodu baştan sona anlaman için 4 haftalık bir yol. Her gün 1–2 saat yeterli.

Kural: Her adımda önce dosyayı oku, sonra "Kendin dene" kısmını yap, sonra "Kendine sor" sorularını sesli cevapla. Takıldığın yeri Claude'a sor.

---

## Hafta 1 · Büyük resim ve toplama

**Oku:** `README.md` (mimari diyagram), `pipeline/config.py`, `pipeline/ingest.py`

**Kavramlar**
- *Pipeline (veri hattı):* veriyi kaynaktan alıp kullanılabilir hâle getiren adımlar zinciri.
- *Landing zone / raw data:* ham veriyi hiç değiştirmeden saklamak. Neden? Bir hata bulursan her şeyi baştan üretebilirsin.
- *Partition:* veriyi parçalara bölmek (burada ay ay). Sadece değişen parça yeniden indirilir.
- *Idempotent:* aynı adımı iki kez çalıştırmak aynı sonucu verir. `fetch_archive` geçmiş ayları tekrar indirmez.
- *Retry / backoff:* servis "çok fazla istek" derse bekleyip tekrar denemek (`_get_json`).
- *Atomic write:* önce geçici dosyaya yazıp sonra adını değiştirmek. Yarım dosya kalmaz.

**Kendin dene**
1. `python -m pipeline.run` çalıştır, `data/raw/archive/` klasörüne bak. Bir JSON dosyasını aç: `meta` ile `payload` ne içeriyor?
2. `config.py`'de konumu kendi şehrinin koordinatlarıyla değiştir, `data/raw` klasörünü yedekleyip tekrar çalıştır.

**Kendine sor**
- Neden ham veriyi işlemeden saklıyoruz?
- Son iki ayı neden her gün yeniden indiriyoruz?

---

## Hafta 2 · Doğrulama, yükleme ve SQL

**Oku:** `pipeline/validate.py`, `pipeline/load.py`, `sql/01` → `sql/04`

**Kavramlar**
- *Data quality (veri kalitesi):* eksik değer, aralık dışı değer, tekrar eden kayıt.
- *Quarantine (karantina):* bozuk satırı silmek yerine nedeniyle ayrı tabloya koymak. "Bu veri neden eksik?" sorusu hep cevaplanabilir.
- *Staging → core → mart:* ham-temiz tablo → iş mantığı uygulanmış tablo → analiz/rapor tablosu. Sektörde çok yaygın bir katman düzeni.
- *DuckDB:* tek dosyada çalışan analitik SQL veritabanı. Aynı SQL'i PostgreSQL veya BigQuery'ye taşıyabilirsin.

**Kendin dene** (Python'da `import duckdb; con = duckdb.connect("data/warehouse.duckdb")`)
```sql
-- 1. Karantinada neler var?
SELECT reason, count(*) FROM quality.quarantine GROUP BY 1;
-- 2. Her yılın en sıcak saati
SELECT extract(year FROM ts) AS yil, max(temperature_c) FROM core.hourly GROUP BY 1 ORDER BY 1;
-- 3. Temmuz'da öğleden sonra (12-18) ortalama risk, gece (0-6) ile karşılaştır
SELECT hour BETWEEN 12 AND 18 AS ogleden_sonra, avg(ffwi)
FROM core.hourly_risk WHERE month = 7 GROUP BY 1;
-- 4. Kendi sorunu yaz: "Yağmur yağan günlerde risk ne kadar düşüyor?"
```

**Kendine sor**
- Ambarı neden her gün sıfırdan kuruyoruz? Bunun bedeli ne olurdu, veri 100 kat büyük olsaydı ne yapardık? (İpucu: *incremental load*)
- İş mantığını neden Python yerine SQL'e koyduk?

---

## Hafta 3 · Risk indeksi ve model

**Oku:** `pipeline/risk.py`, `sql/02_core_hourly_risk.sql`, `pipeline/model.py`

**Kavramlar**
- *Fosberg FFWI:* sıcaklık + nem → yakıtın nemi → rüzgârla birleşince yayılma potansiyeli.
- *Feature (özellik):* modelin girdisi. Saat ve ay *döngüsel* olduğu için sinüs/kosinüs ile kodlanır (23:00 ile 00:00 komşudur).
- *Lojistik regresyon:* her özelliğe bir ağırlık verip 0–1 arası olasılık üreten basit, açıklanabilir model.
- *Zamana göre bölme:* geçmişle eğitip gelecekle test etmek. Rastgele bölseydik model "geleceği görmüş" olurdu (*data leakage*).
- *AUC, kesinlik (precision), duyarlılık (recall), F1:* modelin ne kadar iyi ayırt ettiği, "riskli" dediklerinin ne kadarının gerçekten riskli olduğu, gerçek risklilerin ne kadarını yakaladığı ve ikisinin dengesi.
- *Baseline:* modeli basit bir kuralla (maketin eşikleri) karşılaştırmadan "iyi" diyemezsin.

**Kendin dene**
1. `summary.json` içindeki `model` kısmını aç. Hangi özellik en etkili? Mantıklı mı?
2. `config.HIGH_RISK_THRESHOLD`'u 30'dan 25'e indir, tekrar çalıştır. Metrikler nasıl değişti, neden?
3. `model.py`'ye yağış özelliği eklemeyi dene.

**Kendine sor**
- Rüzgârlı model neden neredeyse kusursuz? (İpucu: hedef nasıl hesaplanıyor?) Bu bize maket hakkında ne söylüyor?
- Gerçek yangın kayıtlarıyla eğitseydik ne değişirdi?

---

## Hafta 4 · Otomasyon, test ve anlatım

**Oku:** `.github/workflows/pipeline.yml`, `tests/`

**Kavramlar**
- *CI/CD:* her değişiklikte testleri çalıştırıp otomatik yayınlamak.
- *Cron / schedule:* belirli saatte otomatik çalıştırma.
- *Test fixture:* testlerde gerçek servise gitmeden kullanılan sahte (sentetik) veri.

**Kendin dene**
1. GitHub'da **Actions** sekmesinde son çalıştırmanın loglarını oku. Her adımın çıktısını bul.
2. `tests/test_validate.py`'ye yeni bir test ekle: rüzgâr −5 km/sa olursa karantinaya düşüyor mu?
3. Bir testi bilerek boz, push et ve workflow'un nasıl durduğunu gör.

---

## Bonus · Bilge modelle nasıl konuşuyor?

**Oku:** `web/src/bilge-model.js` (yukarıdan aşağı, üç bölüm), `web/tests/bilge-model.test.js`

Bilge bir dil modeli (ChatGPT gibi) değildir. "Ağustosta öğleden sonra 38 derece ve %20 nemde risk ne olur?" cümlesini üç adımda cevaplar:

1. **Ayıkla (parsing):** Düzenli ifadeler (*regex*) cümledeki kalıpları bulur: `38 derece` → sıcaklık, `%20` → nem, `ağustos` → 8. ay, `öğleden sonra` → saat 15. Türkçe ekler (*ağustos**ta***) sorun olmasın diye metin önce sadeleştirilir (`normalize`).
2. **Hesapla (inference):** Veri hattının eğittiği lojistik regresyonun katsayıları `summary.json`'dan gelir. Her özellik standartlaştırılır `(x − ortalama) / ölçek`, katsayıyla çarpılır, toplanır (`z`) ve `1 / (1 + e^(−z))` ile 0–1 arası olasılığa çevrilir. Python'daki `model.predict_proba` ile birebir aynı hesap.
3. **Açıkla (explainability):** Her özelliğin `z`'ye katkısı ayrı ayrı bilinir. En büyük katkıyı yapan özellik "sonucu en çok … yukarı/aşağı çekiyor" cümlesine dönüşür. Saat ve ayın sin/cos parçaları tek bir "saat" ve "mevsim" etkisi olarak toplanır.

Ayrıca: verilmeyen değer o ayın gerçek ortalamasıyla tamamlanır ve bu kullanıcıya söylenir. Gerçek dışı değerler (300 °C) reddedilir. Cümlede risk sorulmuyorsa ("Testlerde nem %80'e çıkınca ne oldu?") model değil, hazır cevap devreye girer.

**Kendin dene**
1. `cd web && npm test` çalıştır. Sonra `parseConditions` için yeni bir test yaz: "Eylül sabahı 24 derece, %55 nem".
2. "Rüzgâr 30 km/sa" gibi bir ifadeyi de ayıklayan bir regex ekle. (Model rüzgârı bilmiyor. Bunu kullanıcıya nasıl söylerdin?)
3. Tarayıcı konsolunda `modelProbability` değerini Python'daki `model.predict_proba` ile aynı girdilerle karşılaştır.

**Kendine sor**
- Neden bir dil modeli API'si kullanmadık? (İpucu: maliyet, gizlilik, güvenlik, uydurma cevap riski)
- Bu yaklaşımın sınırı ne? Hangi soruları anlayamaz?

---

**Mülakat anlatımı (ezberle, kendi cümlelerinle söyle)**

> *Bu projede bir orman yangını erken uyarı maketini gerçek veriye bağladım. GitHub Actions günde dört kez Manavgat'ın saatlik hava verisini çekiyor. Her satır doğrulanıyor, bozuk satırlar silinmeden nedeniyle karantinaya alınıyor. Veri DuckDB'ye yükleniyor ve SQL ile Fosberg yangın hava indeksi hesaplanıyor. Sonra şu soruyu sordum: maketin sadece sıcaklık ve nem ölçen sensörü riski ne kadar tahmin edebilir? Lojistik regresyonu zamana göre bölerek test ettim ve maketin sabit eşik kuralıyla karşılaştırdım. En önemli bulgu, rüzgâr ölçümünün eksikliğinin modelin en büyük zayıflığı olmasıydı.*

> *"Let me walk you through my project. I connected a forest-fire early-warning prototype to real data. A daily GitHub Actions job ingests hourly weather for Manavgat, validates each row and quarantines bad rows with a reason instead of deleting them. The data is loaded into DuckDB and the Fosberg Fire Weather Index is computed in SQL. Then I asked whether the prototype's temperature and humidity sensor alone could predict high-risk hours. I trained a logistic regression with a time-based split and compared it with the prototype's fixed-threshold rule. The key takeaway was that the missing wind sensor is the model's biggest weakness."*

**Muhtemel sorular**
- Neden DuckDB? Neden PostgreSQL değil?
- Pipeline yarıda çökerse ne olur? (İpucu: atomic write + idempotent yükleme)
- Veri 100 kat büyüse neyi değiştirirdin?
- Modelin en büyük eksiği ne?
