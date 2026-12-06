# K.U.L.E. · Orman Yangını Erken Uyarı ve Veri Hattı

ESP32 tabanlı bir orman yangını erken uyarı maketi ile, aynı mantığı **gerçek veriye** taşıyan uçtan uca bir veri projesi.

- **Maket:** DHT22 (sıcaklık, nem), MQ-2 (duman) ve IR alev sensörünü okuyan, 2 saniyelik döngüde yeşil / sarı / kırmızı uyarı veren ESP32 devresi.
- **Veri hattı:** Manavgat'ın (Antalya) saatlik hava verisini her gün otomatik toplayan, doğrulayan, SQL ile yangın hava indeksi hesaplayan ve bir makine öğrenmesi modelini yeniden eğiten pipeline.
- **Site:** Kaydırdıkça maketin içinde yolculuk yapılan, verileri ve model sonuçlarını canlı gösteren, soruları yanıtlayan "Bilge" asistanlı tek sayfa.

**Canlı site → [keremokn1.github.io/kule-orman](https://keremokn1.github.io/kule-orman/)** · Okul projesi, Sakarya Üniversitesi, Aralık 2026

<p align="center">
  <a href="https://keremokn1.github.io/kule-orman/"><img src="media/demo.gif" alt="Sitede kaydırdıkça maketin içinde ilerleyen yolculuk: orman girişi, sensör sahası, nehir, mağaradaki ESP32, simülatör ve testler" width="560"></a>
</p>

## Mimari

```mermaid
flowchart LR
    A[Open-Meteo API<br/>saatlik hava verisi] -->|1 · Toplama| B[(data/raw<br/>ay ay ham JSON)]
    B -->|2 · Doğrulama| C{Kurallar}
    C -->|temiz| D[(DuckDB<br/>staging)]
    C -->|bozuk| Q[(quality.quarantine<br/>nedeniyle)]
    D -->|4 · SQL| E[(core.hourly_risk<br/>Fosberg FFWI)]
    E --> F[(mart.daily_risk<br/>mart.month_hour)]
    E -->|5 · Model| M[Lojistik regresyon]
    F & M -->|6 · Dışa aktarma| S[summary.json]
    S --> W[Site + Bilge]
    G[GitHub Actions<br/>günde 4 kez] -.çalıştırır.-> A
```

| Adım | Dosya | Ne yapar |
|---|---|---|
| 1 · Toplama | `pipeline/ingest.py` | Open-Meteo'dan veriyi ay ay çeker, **hiç değiştirmeden** `data/raw/` altına yazar. Limit/hata olursa bekleyip tekrar dener. |
| 2 · Doğrulama | `pipeline/validate.py` | Eksik değer, fiziksel aralık dışı değer ve tekrar eden saatleri bulur. Bozuk satırı silmez, **nedenini yazarak karantinaya alır.** |
| 3 · Yükleme | `pipeline/load.py` | Temiz ve karantina tablolarını DuckDB veri ambarına yükler. Ambar her çalıştırmada sıfırdan kurulur, yani **idempotent**tir. |
| 4 · Dönüştürme | `sql/*.sql` | Saatlik seri → Fosberg Yangın Hava İndeksi → günlük özet → ay × saat örüntüleri. İş mantığı SQL'dedir. |
| 5 · Model | `pipeline/model.py` | DHT22'nin ölçebildiği sıcaklık ve nemle, saat ve mevsimi de kullanarak yüksek riskli saatleri tahmin eden lojistik regresyon. |
| 6 · Dışa aktarma | `pipeline/export.py` | Sitenin okuduğu küçük özet: `web/public/data/summary.json`. |

## Risk nasıl hesaplanıyor?

**Fosberg Yangın Hava İndeksi (FFWI)**, ABD Orman Servisi'nin kullandığı, saatlik sıcaklık, bağıl nem ve rüzgârdan hesaplanan 0–100 arası bir indekstir (Fosberg, 1978). Önce ölü yanıcı maddenin denge nem içeriği bulunur, sonra bu nemin yanmayı ne kadar sönümlediği rüzgârla birleştirilir. Formül hem SQL'de (`sql/02_core_hourly_risk.sql`) hem bağımsız olarak Python'da (`pipeline/risk.py`) yazılıdır. Testler ikisinin aynı sonucu verdiğini doğrular.

Risk bantları (Düşük < 15 ≤ Orta < 30 ≤ Yüksek < 50 ≤ Çok yüksek) bu projede okunabilirlik için seçilmiştir, resmî bir sınıflama değildir.

## Model: maketin sensörleri riski tahmin edebilir mi?

Maketteki DHT22 yalnızca sıcaklık ve nem ölçer, rüzgâr ölçmez. Model şu soruyu cevaplar: *Bu iki değer, günün saati ve mevsimle birlikte, gerçek yangın hava riskini ne kadar tahmin edebilir?*

- **Hedef:** o saatin FFWI değeri ≥ 30 mu?
- **Değerlendirme:** zamana göre bölünür. 2019–2024 ile eğitilir, 2025'ten bugüne hiç görmediği verilerle test edilir.
- **Karşılaştırma:** maketteki sabit eşik kuralı (≥ 35 °C veya nem < %25) ve rüzgâr sensörü eklenmiş bir model.
- Katsayılar JSON'a yazılır ve sitede tarayıcı içinde çalıştırılır. Simülatörde kaydırıcıları oynatınca model olasılığı canlı hesaplanır.

Güncel sonuçlar her gün sitenin "Gerçek veri" bölümünde ve `summary.json` içinde.

## Çalıştırma

```bash
# Veri hattı (Python 3.11+)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt   # tüm paketler hash ile kilitli (requirements.in'den üretilir)
python -m pytest -q            # testler (sentetik veriyle, internet gerekmez)
python -m pipeline.run         # veriyi indir ve işle
python -m pipeline.run --offline   # indirme yapmadan, diskteki ham veriyle

# Site (Node 20+)
cd web
npm ci
npm run dev                    # http://localhost:5173
```

## GitHub'da otomatik çalıştırma

`.github/workflows/pipeline.yml` günde dört kez (ve her push'ta) testleri çalıştırır, veri hattını işletir, yeni veriyi depoya kaydeder ve siteyi GitHub Pages'e yayınlar.

İlk kurulumda bir kez: **Settings → Pages → Source: GitHub Actions** seçin. Sonra **Actions → Veri hattı ve site → Run workflow** ile ilk çalıştırmayı başlatın. İlk çalıştırma 2019'dan bugüne tüm geçmişi indirir (birkaç dakika sürer).

## Klasörler

```
pipeline/        veri hattının Python adımları (1-6)
sql/             dönüşümler: çekirdek tablolar ve analiz tabloları
tests/           pytest testleri + sentetik test verisi üretici
data/raw/        ham veri (ay ay JSON, depoda saklanır)
web/             site (Vite): maket yolculuğu, simülatör, veri bölümü, Bilge
firmware/        ESP32 referans kodu
```

## Sınırlamalar

- Veri bir hava istasyonundan değil, Open-Meteo'nun yeniden analiz (ERA5 tabanlı) ve tahmin modellerinden gelir. Bölgeyi ~10 km çözünürlükte temsil eder.
- FFWI yağışı ve uzun dönem kuraklığı hesaba katmaz. Yağmurdan hemen sonraki saatlerde riski olduğundan yüksek gösterebilir.
- Model gerçek yangın kayıtlarıyla değil, FFWI'dan türetilen "yüksek risk saati" etiketiyle eğitilir. Gerçek yangın kayıtları (ör. NASA FIRMS) bir sonraki adım olabilir.
- Sitedeki simülatör donanıma bağlı değildir. Maketin davranışını gösterir.

---

## English summary

**K.U.L.E.** is a school project that pairs an ESP32-based forest-fire early-warning diorama with an end-to-end data pipeline. A daily GitHub Actions job ingests hourly weather for Manavgat, Türkiye from Open-Meteo, validates every row (bad rows are quarantined with a reason, never silently dropped), loads an idempotently rebuilt DuckDB warehouse, computes the Fosberg Fire Weather Index in SQL, and retrains an explainable logistic-regression model that asks: *can the diorama's temperature and humidity sensor alone predict high fire-weather hours?* The model is evaluated on a time-based hold-out and compared against the diorama's fixed-threshold rule and a model with a wind sensor. Results are exported to a small JSON file that powers the scroll-driven website and its rule-based assistant, "Bilge".

Stack: Python, pandas, DuckDB, SQL, scikit-learn, pytest, GitHub Actions, GitHub Pages, Vite, vanilla JS, ESP32 (Arduino).

## Lisans

MIT
