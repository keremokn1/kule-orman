/*
  K.U.L.E. — ESP32 orman yangını erken uyarı maketi
  -------------------------------------------------
  Sunumdaki 2 saniyelik döngünün kodu:
    Oku → Filtrele (5 okumanın ortalaması) → Karşılaştır (eşikler) → Seviye → Bildir

  Pin planı (sunumdaki tabloyla aynı):
    DHT22  GPIO 4  (dijital)     Yeşil LED  GPIO 25
    MQ-2   GPIO 34 (analog)      Sarı LED   GPIO 26
    IR alev GPIO 35 (dijital)    Kırmızı LED GPIO 27
                                 Buzzer     GPIO 14

  Gerekli kütüphane: "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor".
  Not: MQ-2'nin ham analog değerini ppm'e çeviren katsayılar sensöre göre kalibre
  edilmelidir; aşağıdaki dönüşüm yaklaşık bir başlangıç noktasıdır.
  Bu dosya referans koddur; maketin üzerinde kendi kalibrasyonunla doğrula.
*/
#include <WiFi.h>
#include <DHT.h>
#include "secrets.h"   // secrets.example.h'yi kopyala; bu dosya depoya girmez

// ---- Ayarlar (kalibrasyon değerleri kodun başında, sunumdaki tasarım notu) ----
const char* WIFI_SSID = WIFI_SSID_VALUE;
const char* WIFI_PASS = WIFI_PASS_VALUE;

const float TEMP_YELLOW = 35.0, TEMP_RED = 45.0;   // °C
const float SMOKE_YELLOW = 300, SMOKE_RED = 800;   // ppm (yaklaşık)
const int   SAMPLES = 5;                           // filtre: son 5 okumanın ortalaması
const unsigned long LOOP_MS = 2000;                // 2 saniyelik döngü

// ---- Pinler ----
const int PIN_DHT = 4, PIN_MQ2 = 34, PIN_FLAME = 35;
const int PIN_GREEN = 25, PIN_YELLOW = 26, PIN_RED = 27, PIN_BUZZER = 14;

DHT dht(PIN_DHT, DHT22);
enum Level { GREEN, YELLOW, RED };

float tempBuf[SAMPLES], humBuf[SAMPLES], smokeBuf[SAMPLES];
int bufIndex = 0, bufCount = 0;

float average(const float* b) {
  float s = 0; for (int i = 0; i < bufCount; i++) s += b[i];
  return bufCount ? s / bufCount : 0;
}

float mq2ToPpm(int raw) {
  // 12 bit ADC (0-4095) → yaklaşık 200-10000 ppm aralığına doğrusal eşleme (kalibre et!)
  return 200 + (raw / 4095.0) * 9800;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.begin(WIFI_SSID, WIFI_PASS);           // koparsa her döngüde yeniden dener
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLAME, INPUT);
  for (int p : {PIN_GREEN, PIN_YELLOW, PIN_RED, PIN_BUZZER}) pinMode(p, OUTPUT);
  dht.begin();
  WiFi.mode(WIFI_STA);
  connectWiFi();
}

void loop() {
  static unsigned long last = 0;
  if (millis() - last < LOOP_MS) return;
  last = millis();

  // 1 · Oku
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  float smoke = mq2ToPpm(analogRead(PIN_MQ2));
  bool flame = digitalRead(PIN_FLAME) == LOW;   // çoğu IR alev modülü alevde LOW verir
  if (isnan(t) || isnan(h)) { Serial.println("DHT22 okunamadı"); return; }

  // 2 · Filtrele (halka tampon, son 5 okumanın ortalaması)
  tempBuf[bufIndex] = t; humBuf[bufIndex] = h; smokeBuf[bufIndex] = smoke;
  bufIndex = (bufIndex + 1) % SAMPLES; if (bufCount < SAMPLES) bufCount++;
  float tAvg = average(tempBuf), hAvg = average(humBuf), sAvg = average(smokeBuf);

  // 3 · Karşılaştır → 4 · Seviye
  Level level = GREEN;
  if (flame || sAvg > SMOKE_RED || tAvg > TEMP_RED) level = RED;
  else if (tAvg >= TEMP_YELLOW || sAvg >= SMOKE_YELLOW) level = YELLOW;

  // 5 · Bildir: LED + buzzer (alarmda 1 sn açık / 1 sn kapalı) + seri port / Wi-Fi
  digitalWrite(PIN_GREEN, level == GREEN);
  digitalWrite(PIN_YELLOW, level == YELLOW);
  digitalWrite(PIN_RED, level == RED);
  static bool buzz = false;
  if (level == RED) { buzz = !buzz; digitalWrite(PIN_BUZZER, buzz); }
  else if (level == YELLOW) { digitalWrite(PIN_BUZZER, HIGH); delay(80); digitalWrite(PIN_BUZZER, LOW); }
  else digitalWrite(PIN_BUZZER, LOW);

  // Veri hattıyla aynı biçimde bir satır: ileride bu satırlar bir sunucuya gönderilip
  // aynı doğrulama ve modelden geçirilebilir.
  Serial.printf("{\"temperature_c\":%.1f,\"humidity_pct\":%.0f,\"smoke_ppm\":%.0f,\"flame\":%d,\"level\":%d}\n",
                tAvg, hAvg, sAvg, flame, level);
  connectWiFi();
}
