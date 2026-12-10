# Donanım

K.U.L.E. maketi strafor ve keçeden yapılmış bir orman parçası. Altında bir ESP32, iki duman sensörü, iki alev sensörü, bir sıcaklık-nem sensörü, üç LED ve bir buzzer var. Maketin çalıştırdığı kod [`firmware/kule_esp32/kule_esp32.ino`](../firmware/kule_esp32/kule_esp32.ino) dosyasında. Bu klasör donanımı, kabloları ve gerçek testleri anlatıyor.

## Fotoğraflar

| | |
|---|---|
| ![Maketin yan görünüşü: ESP32 ve breadboard](foto/maket-kablolama.jpg) | ![Maketin altı: sensörlere giden kablolar](foto/maket-alt-gorunum.jpg) |
| ESP32 (önde) ve breadboard (straforun üstünde). Breadboard'un uzun hatları ortak besleme hattı olarak kullanılıyor. | Maketin altı. Sensörler strafordaki deliklerden yukarı bakıyor; sağdaki mavi kart MQ-2 duman sensörü. |

![Kabloların üzerindeki etiketler](foto/kablo-etiketleri.jpg)

Her kablo, hangi sensöre ya da LED'e gittiğini gösteren bantla etiketlendi (Alev, Duman, Nem, Yeşil, Mavi).

## Bağlantı şeması

![ESP32 bağlantı şeması](baglanti-semasi.svg)

| Parça | Sinyal pini | ESP32 pini | Kodda | Besleme (VCC) | Not |
|---|---|---|---|---|---|
| MQ-2 duman · Bölge 1 | AO | GPIO34 | `PIN_SMOKE_1` | 5 V | analog, ADC1 |
| MQ-2 duman · Bölge 2 | AO | GPIO35 | `PIN_SMOKE_2` | 5 V | analog, ADC1 |
| IR alev sensörü · Sol | AO | GPIO32 | `PIN_FLAME_1` | 3,3 V | analog, ADC1 |
| IR alev sensörü · Sağ | AO | GPIO33 | `PIN_FLAME_2` | 3,3 V | analog, ADC1 |
| DHT22 sıcaklık + nem (3 pinli modül) | DATA | GPIO4 | `PIN_DHT` | 3,3 V | dijital. DATA hattının pull-up direnci modül kartında hazır |
| Yeşil LED | anot, 220 Ω ile | GPIO19 | `PIN_LED_GREEN` | pinden | GÜVENLİ |
| Mavi LED | anot, 220 Ω ile | GPIO22 | `PIN_LED_BLUE` | pinden | YÜKSEK RİSK |
| Kırmızı LED | anot, 220 Ω ile | GPIO23 | `PIN_LED_RED` | pinden | YANGIN |
| Aktif buzzer modülü (3 pin) | I/O | GPIO18 | `PIN_BUZZER` | 3,3 V | siren. Kartındaki transistör buzzerı sürer, ESP32 pini yalnızca kontrol sinyali verir. Kod HIGH ile çalıştırıyor |

Neden ADC1 pinleri? ESP32'de Wi-Fi açıkken ADC2 pinleri analog okuma yapamaz. Wi-Fi sürekli açık olduğu için dört analog sensörün hepsi ADC1'e (GPIO32–35) bağlandı.

Pin numaraları maketin kodundan alındı. Breadboard ortadan ikiye ayrılmış: sol yarının artı hattı 5 V (ESP32'nin VIN pini), sağ yarınınki 3,3 V (3V3 pini). İki yarının eksi hattı da ESP32'nin GND'sine bağlı, yani bütün devre ortak toprakta. LED'ler 220 Ω dirençle bağlı.

## Malzeme listesi

Fiyatlar 10 Aralık 2026'da Türkiye'deki elektronik mağazalarından bakılan KDV dahil yaklaşık fiyatlardır; bizim ödediğimiz fiyatlar değildir ve değişebilir.

| Parça | Adet | Yaklaşık birim fiyat | Kaynak |
|---|---|---|---|
| ESP32 geliştirme kartı (WROOM-32 tabanlı) | 1 | 200–295 TL | [Robotistan](https://www.robotistan.com/esp32-wroom32d-devkitv4) |
| DHT22 sıcaklık ve nem sensörü | 1 | 90–95 TL | [Robotistan](https://www.robotistan.com/dht22-sicaklik-ve-nem-sensoru-am2302) |
| MQ-2 duman ve gaz sensörü kartı | 2 | 75–80 TL | [Motorobit](https://motorobit.com/combustible-gas-and-cigarette-smoke-sensor-card-mq-2), [Robotistan](https://www.robotistan.com/flammable-gas-and-smoke-sensor-board-mq-2) |
| IR alev sensörü kartı | 2 | ~30 TL | [Motorobit](https://motorobit.com/fire-sensor-flame-sensor) |
| Aktif buzzer modülü, 3 pin (VCC, GND, I/O; kartında sürücü transistör) | 1 | fiyatına bakılmadı | – |
| LED (yeşil, mavi, kırmızı) + 220 Ω direnç | 3 + 3 | birkaç TL | tahmini |
| Breadboard, 830 delik | 1 | ~39 TL | [SAMM](https://market.samm.com/en/breadboard-830-point-en) |
| Jumper kablo, 40'lı paket | 2–3 | 25–36 TL | [Direnc.net](https://www.direnc.net/jumper-kablo) |

**Elektronik toplamı: yaklaşık 650–800 TL** (buzzer modülü hariç). Strafor, keçe, yapıştırıcı ve maketin süs malzemeleri bu toplama dahil değil.

## Test kayıtları

Aşağıdaki her sayı, maketin ThingsBoard'a gönderdiği gerçek ölçümlerden hesaplandı (4 test oturumu, 4–7 Aralık 2026, 1.463 ölçüm). Aynı kayıtlar sitenin [canlı sayfasında](https://keremokn1.github.io/kule-orman/canli/#hist) grafik olarak görülebilir ve CSV olarak indirilebilir.

**Tepki süresi neyle sınırlı?** Kod alev ve duman sensörlerini 0,5 sn'de bir okuyor ve kararı aynı okumada veriyor. Durum değişince ThingsBoard'a hemen mesaj gidiyor, değişmezse 2 sn'de bir. DHT22 2 sn'de bir okunuyor. Kayıtlarda sensöre alevin tam tutulduğu an olmadığı için "alevi tuttuktan kaç saniye sonra" doğrudan ölçülemiyor. Ölçülebilen şey, alev değerinin kayıtlarda göründüğü her ölçümde kararın da aynı ölçümde verilmiş olması.

| # | Senaryo | Ne yapıldı | Maketin tepkisi | Normale dönüş |
|---|---|---|---|---|
| 1 | **Alev** | Alev sensörlerine 24 kez alev tutuldu (20 sol, 3 sağ, 1 kez alarm testiyle aynı anda) | Alev ham değerinin 2500'ün altına indiği **119 ölçümün 119'unda** YANGIN: kırmızı LED + siren. Alev görülen ölçümde ham değer 0–2458 (ortanca 225) | ortanca **0,5 sn**, en geç 21 sn |
| 2 | **Duman** | MQ-2'lere 8 kez duman verildi | 8'inde de YÜKSEK RİSK (mavi LED), hepsinin nedeni duman > 1200. En yüksek ölçüm 3437 / 4095 | ortanca **1 sn**, en geç 2 sn |
| 3 | **Sıcaklık** | Henüz yapılmadı. Testler boyunca oda 23,2–26,4 °C'ydi | 40 °C eşiğine hiç ulaşılmadı | – |
| 4 | **Nem** | Ayrı bir nem testi yapılmadı. Nem %32–61 arasında değişti | Kodda nem tek başına alarm vermez, yalnızca risk skorunu yükseltir (bkz. kalibrasyon notları) | – |
| 5 | **Alarm testi** | ThingsBoard panelinden "alarm testi" komutu 3 kez gönderildi | Her seferinde YANGIN (sektör: TEST) ve siren | birkaç sn |

Alev alarmlarının süresi ortanca 3,4 sn, en uzunu 145 sn (alev uzun süre tutulduğunda). Maketin GÜVENLİ dediği ölçümlerin hiçbirinde alev ham değeri 2500'ün altına inmedi (en düşük 2631).

### Sunumdan önce yapılabilecek testler

- **Sıcaklık:** Saç kurutma makinesini DHT22'ye uzaktan, kısa süre tutun. 40 °C'yi geçince mavi LED yanmalı. Plastiği eritmemek için yakın tutmayın.
- **Isınma:** Maketi açtıktan sonra 5 dakika bekleyip duman değerlerinin oturmasını izleyin (aşağıya bakın).

## Kalibrasyon notları

### MQ-2'nin ısınması

MQ-2'nin içinde bir ısıtıcı var. Satıcı sayfaları ön ısınma için yaklaşık 20 saniye yazıyor ([örnek](https://gorsuelektronik.com/mq-2-duman-gaz-sensoru-modulu)). Bizim kayıtlarda ise değerler açılıştan sonra birkaç dakika boyunca dalgalanıp genel olarak düştü:

| Oturum | Açılışta (Bölge 1 / 2) | 2 dk sonra | 5 dk sonra | 10 dk sonra |
|---|---|---|---|---|
| 7 Ara, sabah | 406 / 268 | 301 / 295 | 256 / 245 | – |
| 7 Ara, öğleden sonra | 546 / 442 | 413 / 374 | 490 / 442 | 385 / 341 |

Açılıştaki en yüksek değer (546) eşiğin (1200) yarısından az olduğu için ısınma sırasında yanlış alarm görülmedi. Yine de **sunumda maketi en az 5 dakika önce açın.**

### Eşikler veriyle karşılaştırıldığında

Eşikler kodda sabit. Gerçek kayıtlarda karşılarına çıkan değerler şöyle:

| Sensör | Temiz havada / alev yokken | Test sırasında | Koddaki eşik |
|---|---|---|---|
| MQ-2 Bölge 1 | 242–1193 (ortanca 319) | en yüksek 2064 | > 1200 → YÜKSEK RİSK |
| MQ-2 Bölge 2 | 176–1200 (ortanca 229) | en yüksek 3437 | > 1200 → YÜKSEK RİSK |
| IR alev (sol, sağ) | en düşük 2631, çoğunlukla 4095 | 0–2458 | < 2500 → YANGIN |
| DHT22 sıcaklık | 23,2–26,4 °C | – | > 40 °C → YÜKSEK RİSK |

- Duman eşiği (1200), temiz havadaki ortanca değerin yaklaşık 4 katı. GÜVENLİ ölçümlerde en yüksek 1193 ve 1200 görüldü: bunlar dumanın yükselip eşiğe dayandığı anlar.
- Alev sensöründe alev yokken değer 4095'e yakın, alev görünce 2458'in altına iniyor. 2500 eşiği bu iki grubu ayırıyor, ama boşluk dar (2458 ile 2631 arası). Güçlü güneş ışığı ya da lamba kızılötesi yaydığı için alev sensörünü yanıltabilir.
- MQ-2 ve alev sensörlerinin kartlarındaki potansiyometreler yalnızca dijital çıkışın (DO) eşiğini ayarlar. Kod analog çıkışı (AO) okuduğu için eşikler kodda.

### Risk skoru ve nem

Kod her okumada 0–100 arası bir risk skoru hesaplıyor:

```
risk = duman·0,4 + kuruluk·0,3 + sıcaklık·0,3
duman    : 300 → 0, 3500 → 100
kuruluk  : nem %80 → 0, %15 → 100
sıcaklık : 20 °C → 0, 50 °C → 100
alev görülürse risk = 95
```

Risk skoru 50'yi geçerse (> 50) YÜKSEK RİSK. Duman temiz havadayken (duman puanı 0), nem %15'e inse ve sıcaklık 40 °C olsa bile skor **en fazla 49** olur. Kâğıt üzerinde hesap 50 çıkıyor; kodda 49 çıkmasının nedeni Arduino'nun `map()` fonksiyonunun tam sayıyla çalışması:

- sıcaklık puanı: `map(40, 20, 50, 0, 100)` = (40 − 20) × 100 / 30 = 2000 / 30 = **66** (66,67'nin küsuratı atılır)
- kuruluk puanı: `map(15, 80, 15, 0, 100)` = **100**
- risk: `(int)(0 × 0,4 + 100 × 0,3 + 66 × 0,3)` = `(int)(49,8)` = **49** (yine küsurat atılır)

Bu bir sınır durumu: kâğıttaki hesapla bile skor 50'de kalır ve kural "50'den büyük" olduğu için alarm yine yok. Sıcaklık 40,0 °C'yi geçtiği anda da zaten "sıcaklık > 40" kuralı devreye girer. Yani **nem tek başına alarm vermez**: düşük nem, duman ya da sıcaklıkla birlikteyken alarmı hızlandırır. Gerçek kayıtlarda alev dışındaki en yüksek risk skoru 62'ydi ve dumandan geliyordu.

### 5 V / 3,3 V uyarısı

MQ-2'ler breadboard'un 5 V'luk yarısından besleniyor, çünkü ısıtıcıları 5 V ister. Analog çıkışları (AO) ise doğrudan ESP32'nin GPIO34 ve GPIO35 pinlerine gidiyor. 5 V ile beslenen bir MQ-2'nin analog çıkışı yoğun dumanda 3,3 V'u geçebilir; ESP32'nin girişleri 3,3 V'tan yüksek gerilim için tasarlanmamıştır. Testlerdeki en yüksek duman değeri 3437 (tavan 4095), yani bu testlerde tavana dayanılmadı. Kalıcı bir kurulumda AO hattına bir gerilim bölücü koymak güvenli olur: AO → 10 kΩ → ESP32 pini → 15 kΩ → GND. Çıkış = 5 V × 15 / (10 + 15) = 3,0 V, yani en kötü durumda bile 3,3 V'un altında kalır. Bölücü okunan değerleri 0,6 ile çarptığı için koddaki 1200 eşiği de yeniden ayarlanmalıdır.

Alev sensörleri, DHT22 ve buzzer 3,3 V'luk yarıdan besleniyor; çıkışları ESP32'nin gerilim aralığında kalıyor.

## Olası iyileştirmeler

- **Alev için onay (debounce):** Şu an tek bir okuma 2500'ün altına inince alarm veriliyor. Alarm için art arda 2–3 okumanın eşiğin altında olması beklenebilir. Okuma 0,5 sn'de bir yapıldığı için bu alarmı en fazla 0,5–1 sn geciktirir; buna karşılık tek okumalık parazitler ve anlık yansımalar elenir.
- **Alev için iki eşik (histerezis):** Alarma girmek için < 2500, alarmdan çıkmak için > 2700 gibi iki ayrı eşik. Değer eşiğin hemen çevresinde gidip gelirken alarmın sürekli açılıp kapanmasını önler. Gerçek kayıtlarda alev olan ve olmayan ölçümler arasındaki boşluk dar (2458 ile 2631 arası) olduğu için bu iki öneri en çok burada işe yarar.
- **MQ-2 çıkışına gerilim bölücü:** Yukarıdaki 5 V / 3,3 V uyarısına bakın.
- **Duman eşiğini sabit değil, tabana göre belirlemek:** Her MQ-2'nin temiz havadaki değeri farklı (kayıtlarda Bölge 1 ortanca 319, Bölge 2 ortanca 229) ve açılıştan sonra birkaç dakika değişiyor. Açılıştan sonraki ilk dakikaların ortalamasını taban alıp "tabanın X katı" gibi bir eşik kullanmak iki sensörü eşit hassasiyete getirir.

