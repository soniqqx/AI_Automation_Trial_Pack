# Morning Sales Brief Bot

โปรแกรมรวบรวมยอดขายอัตโนมัติจากไฟล์ export ของ **Shopee**, **Lazada** และ **TikTok Shop** คำนวณตัวเลขสำคัญด้วยโค้ด 100% และให้ AI เรียบเรียงเป็นสรุปตอนเช้าภาษาไทย (5 bullets + ข้อควรระวัง 1 ข้อ) ที่ผู้จัดการอ่านจบใน 30 วินาที พร้อมระบบตรวจสอบตัวเลขย้อนกลับ (Number Guard) และรองรับการส่งเข้า Lark Webhook

---

## วิธีติดตั้งและรัน (ภายใน 5 นาที)

### 1. สิ่งที่ต้องมี
- **Node.js `>= 20.0.0`** (`node -v`)
- **Gemini API Key** (ใช้รุ่นฟรีจาก Google AI Studio ได้ — หรือรันด้วย `--no-ai` เพื่อทดสอบโดยไม่ใช้ key)

### 2. ติดตั้งแพ็กเกจ
```bash
npm install
```

### 3. ตั้งค่า `.env`
คัดลอกไฟล์ตัวอย่างแล้วใส่ค่า `GEMINI_API_KEY` (ห้าม commit ไฟล์ `.env` ขึ้น Git):
```bash
# macOS / Linux
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

ตัวอย่างค่าใน `.env`:
```env
GEMINI_API_KEY=your_real_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite

# โบนัส (ใส่เมื่อต้องการใช้ --send-lark)
LARK_WEBHOOK_URL=

# ตัวเลือกปรับโฟลเดอร์ (ไม่ใส่จะใช้ค่าเริ่มต้น)
DATA_DIR=./data
OUTPUT_DIR=./output
```
*(หากต้องการกำหนดลำดับโมเดลสำรองเองเมื่อ API เกิด HTTP 503/429/404 สามารถตั้ง `GEMINI_FALLBACK_MODELS=model-a,model-b` เพิ่มได้)*

### 4. รันสร้างรายงานประจำวันที่ 7 ธ.ค. 2026
```bash
npm run brief
```
*(ค่าเริ่มต้นของ `--date` ตั้งไว้ที่ `2026-12-07` เพื่อให้รันกับชุดข้อมูลตัวอย่างได้ทันที และสามารถระบุวันอื่นได้ด้วย `-- --date YYYY-MM-DD`)*

ระบบจะสร้างไฟล์ผลลัพธ์ 3 ไฟล์ในโฟลเดอร์ `output/`:
- **`output/brief-2026-12-07.md`** — สรุปสำหรับผู้จัดการ (5 bullets + ข้อควรระวัง 1 ข้อ อ่านจบใน 30 วินาที)
- **`output/metrics-2026-12-07.json`** — ตัวเลขที่โค้ดคำนวณทั้งหมด (Source of Truth) + ผลตรวจสอบ Number Guard รายตัวเลข
- **`output/normalized-orders.csv`** — ตารางรวมออเดอร์ที่ทำความสะอาดแล้วทุกวันจากทั้ง 3 แพลตฟอร์ม (UTF-8 BOM เปิดใน Excel เพื่อ Filter ทวนยอดได้ทันที)

### คำสั่งอื่นๆ และ CLI Flags
```bash
# รันโดยระบุวันอื่น (YYYY-MM-DD) — ระบบจะเทียบกับวันก่อนหน้าให้อัตโนมัติ
npm run brief -- --date 2026-12-06

# รันแบบไม่เรียก AI (ใช้เทมเพลตสรุปจากตัวเลขโค้ดแทน)
npm run brief -- --no-ai

# โบนัส: บันทึกไฟล์ผลลัพธ์และส่ง Lark Interactive Card ผ่าน Webhook
npm run brief -- --send-lark

# รันตรวจสอบ TypeScript, ชุดทดสอบทั้งหมด (11 ไฟล์ / 103 tests) และ Build
npm run typecheck
npm test
npm run build
```

| Flag | คำอธิบาย |
| :--- | :--- |
| `--date YYYY-MM-DD` | วันที่ต้องการสรุปยอด (ค่าเริ่มต้น `2026-12-07`) เปรียบเทียบกับวันก่อนหน้า |
| `--data-dir <path>` | โฟลเดอร์เก็บไฟล์ CSV ทั้ง 4 ไฟล์ (ค่าเริ่มต้น `./data` หรือ `DATA_DIR`) |
| `--output-dir <path>` | โฟลเดอร์ปลายทางสำหรับบันทึกผลลัพธ์ (ค่าเริ่มต้น `./output` หรือ `OUTPUT_DIR`) |
| `--no-ai` | ข้ามการเรียก Gemini API และใช้เทมเพลตสรุปจากโค้ดแทน |
| `--send-lark` | ส่งสรุปแบบ Lark Interactive Card เข้า `LARK_WEBHOOK_URL` |
| `--skip-invalid-rows` | ข้ามแถวที่ข้อมูลเสียหายอัตโนมัติ (เหมาะสำหรับรัน Cron/CI) |
| `--strict-headers` | บังคับให้หยุดทันทีหากพบคอลัมน์แปลกปลอมใน CSV |
| `--excel-date-order dmy\|mdy` | ระบุลำดับวัน/เดือนเมื่อไฟล์ Shopee/Lazada ถูกเปิดแล้วกด Save ใน Excel |

---

## Flow การทำงานของระบบ (System Flow)

```mermaid
flowchart TD
    A["1. File & Schema Detection (csvValidator + datasetDetector)"] -->|ไฟล์เสีย / ขาด / ซ้ำ| E1["Fail-fast + แจ้งวิธีแก้ภาษาไทย"]
    A --> B["2. Platform Parsing & Normalization (products + shopee/lazada/tiktok)"]
    B --> C{"พบแถวเสีย (Quarantine)?"}
    C -->|เสีย 100% ทั้งแพลตฟอร์ม| E2["Fail-fast กันยอดหายทั้งช่องทาง"]
    C -->|เสียบางแถว| Q["TTY: ถามยืนยัน [y/N] / CI: หยุด (เว้น --skip-invalid-rows)"]
    C -->|ปกติ หรือยืนยันข้าม| D["3. Deterministic Metrics Engine (calculator.ts)"]
    D --> E["4. AI Summary + Number Guard (promptBuilder + geminiClient + numberGuard)"]
    E -->|เลขไม่ตรง JSON| R["Retry พร้อมส่งเลขที่ผิดกลับไปแก้"]
    E -->|HTTP 503 / 429 / 404| M["Auto-failover ไปโมเดลสำรอง"]
    R -->|ยังไม่ผ่าน / ไม่มี Key / --no-ai| FB["Fallback Template (deterministic)"]
    M -->|ล่มทุกโมเดล| FB
    E -->|ผ่าน Number Guard 100%| O["5. Output & Delivery"]
    FB --> O
    O --> O1["output/brief-YYYY-MM-DD.md"]
    O --> O2["output/metrics-YYYY-MM-DD.json"]
    O --> O3["output/normalized-orders.csv"]
    O -->|--send-lark| O4["Lark Interactive Card"]
```

1. **File & Schema Detection:** สแกนโฟลเดอร์ `data/` ตรวจความสมบูรณ์ของไฟล์ CSV ทุกไฟล์ แล้วจับคู่ว่าเป็น `shopee`, `lazada`, `tiktok` หรือ `products` จากลายเซ็นหัวตาราง (`schemaRegistry.ts`) โดยไม่ยึดติดชื่อไฟล์
2. **Parsing, Normalization & Quarantine:** แปลงข้อมูลแต่ละแพลตฟอร์มเข้าสู่โครงสร้างกลาง (`NormalizedOrderLine`) ทำความสะอาดวันที่, SKU, ราคา และสถานะ พร้อมคัดแยกแถวที่ผิดปกติออกเป็น Quarantine (`rejectedRows`)
3. **Deterministic Metrics Engine:** กรองออเดอร์เฉพาะ `targetDate` และ `previousDate` คำนวณ 7 นิยามหลักของโจทย์, breakdown รายแพลตฟอร์ม และจัดอันดับสัญญาณความเปลี่ยนแปลงทางสถิติ (`watchOutSignals`) ด้วยโค้ดล้วนๆ
4. **AI Summary + Number Guard:** ส่งเฉพาะ JSON ตัวเลขที่โค้ดคำนวณให้ Gemini เขียนคำบรรยายตาม Structured JSON Schema จากนั้น `numberGuard.ts` ดึงตัวเลขทุกตัวในคำตอบมาตรวจเทียบกับ whitelist หากผิดจะสั่ง retry หรือสลับใช้ fallback template
5. **Output & Delivery:** บันทึก 3 ไฟล์แยกตามการใช้งาน (`brief-*.md`, `metrics-*.json`, `normalized-orders.csv`) และส่งเข้า Lark Webhook เมื่อระบุ `--send-lark`

---

## Edge Cases ที่ระบบรับมือ

### 1. ไฟล์นำเข้าและโครงสร้าง CSV (`csvValidator.ts`, `datasetDetector.ts`)
- **เปลี่ยนชื่อไฟล์ export:** ตรวจจับแพลตฟอร์มจากหัวตาราง ไม่ได้ hardcode ชื่อไฟล์ เช่น เปลี่ยนชื่อ `shopee_orders.csv` เป็นไฟล์วันที่ก็ยังอ่านได้ และข้ามไฟล์ระบบอัตโนมัติ (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `.gitkeep`, โฟลเดอร์ย่อย)
- **ไฟล์ไม่ใช่ CSV จริงหรือไฟล์เสียหาย:** ตรวจนามสกุล `.csv`, ไฟล์ว่าง 0 bytes, ตรวจ magic bytes กันไฟล์ไบนารีที่ถูกเปลี่ยนนามสกุลเป็น `.csv` (`.xlsx`/`.zip`, `.xls`, `.pdf`, รูปภาพ และ NUL byte), บังคับ UTF-8 ที่ถูกต้อง, ตรวจ CSV โครงสร้างพัง (เช่น quote ไม่ปิด / จำนวนคอลัมน์ไม่เท่ากัน) และหัวตารางซ้ำ
- **ไฟล์ขาด / ไฟล์ซ้ำแพลตฟอร์มเดียวกัน:** หยุดทำงานทันที (fail-fast) หากขาดไฟล์ใดหนึ่งใน 4 ชุด หรือมีไฟล์แพลตฟอร์มเดียวกันมากกว่า 1 ไฟล์ (`DUPLICATE_DATASET`) เพื่อป้องกันการนับยอดซ้ำ
- **แพลตฟอร์มเพิ่มคอลัมน์ใหม่ในอนาคต:** ค่าเริ่มต้นยอมรับคอลัมน์เพิ่มพร้อมแจ้งเตือน (`EXTRA_HEADERS`) เพื่อให้รันต่อได้ หรือเปิดโหมดเข้มงวดด้วย `--strict-headers`

### 2. ข้อมูลสกปรกและการทำความสะอาด (`normalizers.ts`, `rowValidation.ts`, parsers)
- **Shopee export bug vs Lazada 1 แถวต่อ 1 ชิ้น:**
  - **Shopee:** ลบแถวซ้ำทุกคอลัมน์ด้วย exact-row fingerprint (ตัดแถวซ้ำจาก export bug 4 แถวในชุดข้อมูลจริง) และ cross-check `Quantity × Deal Price === Product Subtotal` (`PRICE_MISMATCH`)
  - **Lazada:** **ไม่ลบแถวซ้ำ** เพราะซื้อ 2 ชิ้นจะแสดง 2 แถว แต่จะนับจำนวนออเดอร์แบบไม่ซ้ำด้วย `(platform, orderId)`
- **รูปแบบวันที่ 3 แพลตฟอร์ม + กับดัก Excel Save:**
  - แปลงวันที่ตามเวลาไทยตรงๆ ไม่ shift timezone และใช้ UTC calendar arithmetic เวลาหาวันก่อนหน้า (รองรับสิ้นเดือน, สิ้นปี และปีอธิกสุรทิน)
  - แปลงปี พ.ศ. → ค.ศ. (`-543`) สำหรับ TikTok และปฏิเสธวันที่ไม่มีจริงในปฏิทิน (เช่น `30 ก.พ.`, `31 เม.ย.`)
  - **กรณีไฟล์ Shopee/Lazada ถูกเปิดแล้วกด Save ใน Excel** จนวันที่กลายเป็น `D/M/YYYY` หรือ `M/D/YYYY`: ระบบจะ **ไม่เดาลำดับวัน/เดือนเอง** เพื่อกันข้อมูลเพี้ยนเงียบๆ แต่จะหยุดแจ้งเตือนพร้อมแนะนำให้ใช้ไฟล์ดิบหรือระบุ `--excel-date-order dmy|mdy`
- **SKU และสินค้าที่ไม่อยู่ในตารางหลัก:** ลบขีด/เว้นวรรค/ตัวพิมพ์เล็ก (`GC-0640`, `ss0800 `, `BT 0750`) เพื่อเทียบกับ `products.csv` — หากพบ SKU ใหม่ที่ยังไม่มีใน `products.csv` ระบบไม่ล่ม แต่ใช้ชื่อสินค้าจากไฟล์ออเดอร์พร้อมรายงานจำนวน `unknownSkuCount` แยกไว้
- **สถานะ ราคา และจำนวนที่ผิดปกติ:** รองรับชื่อสถานะทั้งอังกฤษ/ไทย และตัวสะกด `cancelled`/`canceled`, รองรับราคาติด `฿` และลูกน้ำ — หากพบสถานะที่ไม่รู้จัก, ราคาติดลบ, จำนวน `<= 0` หรือช่องบังคับว่าง จะแยกเข้า Quarantine แทนการเดาค่า
- **นโยบายรับมือแถวเสีย 3 ระดับ (Quarantine Policy):**
  - **เสียทั้งแพลตฟอร์ม (100% rejected):** หยุดทำงานทันที (fail-fast) ป้องกันรายงานที่หายไปทั้งช่องทาง
  - **เสียบางแถว (รันหน้า Terminal / Interactive TTY):** สรุปปัญหาแยกตามคอลัมน์และเลขแถวเป็นภาษาไทย แล้วถามยืนยัน `[y/N]` ว่าจะข้ามแถวเสียหรือไม่
  - **เสียบางแถว (รัน Cron/CI Non-interactive):** หยุดทำงานเพื่อความปลอดภัย เว้นแต่ระบุ `--skip-invalid-rows`

### 3. การคำนวณตัวเลข (`calculator.ts`)
- **กรองวันที่สั่งซื้ออย่างเคร่งครัด:** ไฟล์ตัวอย่างมีออเดอร์วันที่ `2026-12-05` และ `2026-12-08` ปนอยู่ ระบบคัดเอาเฉพาะ `targetDate` และ `previousDate` เท่านั้น
- **วันว่างและการหารด้วยศูนย์:** หากวันเป้าหมายไม่มีออเดอร์ที่นับยอดขาย → `AOV = 0` (ไม่เกิด `NaN`/`Infinity`) และหากวันก่อนหน้าเป็น `0` → `% change = null`
- **Tie-breaker ของ Top 5 แบบ Deterministic:** เรียงตาม `ยอดขาย (บาท) มาก→น้อย` → `จำนวนชิ้น มาก→น้อย` → `SKU A→Z`
- **Floating-point rounding:** ใช้ `roundThb()` และ `roundPercentage()` ด้วย `Number.EPSILON` เพื่อไม่ให้ทศนิยมคลาดเคลื่อน

### 4. AI Guardrail, API Failure และ Lark Webhook (`geminiClient.ts`, `numberGuard.ts`, `larkWebhook.ts`)
- **ป้องกัน AI แต่งตัวเลข (`numberGuard.ts`):** ตรวจตัวเลขทุกตัวในคำตอบ AI เทียบ whitelist จากโค้ด โดย mask ชื่อสินค้าที่มีตัวเลขติดอยู่ก่อน (เช่น `750 ml`, `5 pcs`, `26 cm`) และรองรับวันที่ทั้ง ค.ศ./พ.ศ. หากพบตัวเลขแปลกปลอมจะสั่ง **retry** พร้อมส่งรายการเลขที่ผิดกลับไปให้ Gemini แก้
- **API ล่ม / Rate limit / ไม่มี Key:** ส่ง `GEMINI_API_KEY` ผ่าน HTTP header `x-goog-api-key` (ไม่ใส่ใน URL), ตั้ง timeout 30 วินาที, สลับโมเดลสำรองอัตโนมัติเมื่อเจอ HTTP `503`/`429`/`404`, และสลับใช้ `fallbackBrief.ts` เพื่อให้ทีมขายได้รายงานที่ตัวเลขถูกต้องทุกเช้า
- **Lark Webhook logical errors:** ตรวจทั้งรูปแบบ URL, timeout 15 วินาที, HTTP status และ body (`code !== 0` หรือ `StatusCode !== 0` เนื่องจาก Lark API คืน HTTP 200 แม้ส่งไม่สำเร็จ)

---

## การตัดสินใจในการออกแบบ (Design Decisions & Trade-offs)

1. **โค้ดคำนวณ 100%, AI เรียบเรียงเท่านั้น (Separation of Concerns + Number Guard)**
   - **ตัดสินใจ:** ไม่ส่งไฟล์ CSV ดิบให้ AI แต่ส่งเฉพาะ JSON ที่คำนวณแล้ว (`AiPromptContext`) คุม output ด้วย `responseSchema` + `temperature: 0.2` แล้วตรวจตัวเลขทุกตัวย้อนกลับด้วย `numberGuard.ts`
   - **เหตุผล:** ตอบโจทย์กฎเหล็กว่า AI ห้ามคำนวณหรือแต่งตัวเลขเอง และทิ้งหลักฐานตรวจสอบรายตัวเลข (`briefAudit.verification.verifiedNumbers`) ไว้ใน `metrics-<date>.json`

2. **Bullet 1 แบบตรงไปตรงมา และ Watch-out แบบจัดอันดับตามสถิติ (Rank-based, ไม่ตั้ง Threshold ตายตัว)**
   - **ตัดสินใจ:**
     - **Bullet 1** รายงานยอดขายรวม ส่วนต่าง และ `%` เทียบเมื่อวานตรงไปตรงมา ไม่ใส่คำบรรยายลอยๆ ของ AI (เช่น "แพลตฟอร์ม X เป็นตัวขับเคลื่อนหลัก")
     - **Watch-out** ให้โค้ดจัดอันดับความเปลี่ยนแปลงในทิศทางลบที่เด่นชัดที่สุดเทียบเมื่อวาน (`watchOutSignals` สูงสุด 2 อันดับ เช่น วันที่ 7 ธ.ค. คือออเดอร์คืนสินค้ารวม `+133.33%` และยอดขาย Lazada `-40.66%`) แล้วบังคับ AI รายงานเป็นข้อเท็จจริงล้วนๆ **ห้ามเดาสาเหตุ** (เช่น คุณภาพสินค้า, ขนส่ง, สต็อก) และ **ห้ามสั่งงานแทนเจ้าของธุรกิจ**
   - **เหตุผล:** ชุดข้อมูลตัวอย่างมีเพียง 2 วันเต็ม (`2026-12-06` และ `2026-12-07`) ยังไม่พอคำนวณ rolling baseline หรือ z-score และเกณฑ์ว่าตัวเลขแค่ไหน "ผิดปกติ" ขึ้นอยู่กับธรรมชาติของแต่ละธุรกิจ การใช้ rank-based statistical signals จึงซื่อสัตย์ต่อข้อมูลที่มีโดยไม่มี magic numbers *(ในระบบจริงที่มีข้อมูลย้อนหลัง 14–30 วัน สามารถต่อยอดเป็น rolling baseline หรือ threshold ที่ตั้งค่าตามแต่ละธุรกิจได้ทันที)*

3. **แยกไฟล์ผลลัพธ์เป็น 3 ไฟล์ตามกลุ่มผู้อ่าน**
   - **ตัดสินใจ:** แยก `brief-<date>.md` (สรุปสั้น 15 บรรทัด), `metrics-<date>.json` (ตัวเลขละเอียด + Audit Trail), และ `normalized-orders.csv` (UTF-8 BOM สำหรับ Excel)
   - **เหตุผล:** ผู้จัดการอ่านจบได้จริงใน 30 วินาทีโดยไม่รกตากับ metadata, ผู้ตรวจระบบเช็กตัวเลขและ Number Guard ได้ครบใน JSON, และทีมขายสามารถเปิด CSV ใน Excel เพื่อ Filter ทวนยอดเองได้โดยภาษาไทยไม่เพี้ยน

4. **ไม่เดารูปแบบวันที่จาก Excel แบบอัตโนมัติ (`--excel-date-order` เป็น Opt-in)**
   - **ตัดสินใจ:** ปฏิเสธวันที่รูปแบบ `D/M/YYYY` หรือ `M/D/YYYY` ในไฟล์ Shopee/Lazada จนกว่าผู้ใช้จะระบุ `--excel-date-order dmy|mdy`
   - **เหตุผล:** Excel บน Windows และ macOS ต่าง locale แปลงวัน/เดือนสลับกันได้ (เช่น `6/12/2026` อาจถูกตีความเป็น 12 มิ.ย.) การ fail-fast ปลอดภัยกว่าการเดาแล้วได้ยอดขายผิดวันแบบเงียบๆ

5. **Quarantine Pattern แทนการเงียบข้ามแถวเสีย หรือพังตั้งแต่แถวแรก**
   - **ตัดสินใจ:** สะสมแถวเสียทั้งหมดแล้วสรุปรายคอลัมน์ก่อนตัดสินใจ (fail-fast เมื่อเสียทั้งแพลตฟอร์ม, ถามยืนยันเมื่อรัน TTY, หยุดเมื่อรัน Cron/CI เว้นใส่ `--skip-invalid-rows`)
   - **เหตุผล:** ไม่ปล่อยให้ยอดขายหายเงียบๆ และช่วยให้คนทำงานเห็นภาพรวมทีเดียวว่าต้องแก้คอลัมน์ไหนบ้างแทนที่จะเจอทีละบรรทัด

6. **ตรวจไฟล์จาก Schema Signature + รองรับ Schema Versioning (`schemaRegistry.ts`)**
   - **ตัดสินใจ:** จับคู่ไฟล์จากชุดหัวตารางที่ลงทะเบียนเป็นเวอร์ชัน (`v1` และเพิ่ม `v2` ได้โดยไม่แก้ parser หลัก)
   - **เหตุผล:** ไฟล์ export จริงมักถูกเปลี่ยนชื่อหรือเพิ่มคอลัมน์เมื่อแพลตฟอร์มอัปเดตระบบ การแยก schema registry ช่วยให้ดูแลรักษาต่อได้ง่าย

---

## โครงสร้างโปรเจกต์

```text
src/
├── index.ts                # จุดเริ่มรัน CLI: คุมลำดับการทำงานตั้งแต่โหลดไฟล์จนถึงบันทึกผลและส่ง Lark
├── types/sales.ts          # นิยาม Type กลาง (NormalizedOrderLine, DayMetrics, SalesBriefPayload)
├── parsers/                # Step 1–2: ตรวจไฟล์ CSV, เดาแพลตฟอร์มจากหัวตาราง, คลีนและรวมข้อมูล
│   ├── schemaRegistry.ts   # ตารางจับคู่ชื่อคอลัมน์แบบมีเวอร์ชัน (Shopee, Lazada, TikTok, Products)
│   ├── csvValidator.ts     # ตรวจนามสกุล .csv, กันไฟล์ไบนารี/Excel, ตรวจ UTF-8 และหัวตารางซ้ำ
│   ├── datasetDetector.ts  # ระบุไฟล์แต่ละแพลตฟอร์มจากเนื้อหาหัวตาราง (ไม่ยึดติดชื่อไฟล์)
│   ├── normalizers.ts      # แปลงวันที่ พ.ศ.→ค.ศ., SKU มาตรฐาน, ราคา ฿ และสถานะ 5 ระดับ
│   ├── rowValidation.ts    # ตรวจข้อมูลทีละแถวและแยกแถวเสียออก (Quarantine pattern)
│   ├── productsParser.ts   # อ่าน products.csv เป็นตารางเทียบ SKU → ชื่อสินค้ามาตรฐาน
│   ├── shopeeParser.ts     # Shopee: ลบแถวซ้ำจาก export bug + เช็ก Quantity × Deal Price
│   ├── lazadaParser.ts     # Lazada: 1 แถว = 1 ชิ้น (ห้ามลบแถวซ้ำ)
│   └── tiktokParser.ts     # TikTok Shop: วันที่ พ.ศ. + ราคาติดสัญลักษณ์ ฿
├── metrics/
│   └── calculator.ts       # Step 3: คำนวณตัวเลขทั้งหมดตามนิยามโจทย์แบบ deterministic 100%
├── ai/                     # Step 4: จัดอันดับ watchOutSignals, เรียก Gemini และตรวจตัวเลข
│   ├── promptBuilder.ts    # สร้าง AiPromptContext, watchOutSignals และ System/User Prompt
│   ├── geminiClient.ts     # เรียก Gemini Structured JSON API + retry + model auto-failover
│   ├── numberGuard.ts      # ดึงตัวเลขทุกตัวในคำตอบ AI มาเช็กย้อนกลับกับ JSON จากโค้ด 100%
│   └── fallbackBrief.ts    # เทมเพลตสำรองภาษาไทยจากโค้ดเมื่อไม่มี API Key หรือ API ขัดข้อง
└── output/                 # Step 5: แสดงผล terminal, สร้างไฟล์รายงาน และส่ง Lark
    ├── markdownReport.ts   # สร้าง brief-<date>.md, metrics-<date>.json และ normalized-orders.csv
    ├── larkWebhook.ts      # ส่ง Lark Interactive Card ผ่าน Webhook (โบนัส)
    └── cliMessages.ts      # แปลข้อความแจ้งเตือนและ error เป็นภาษาไทยที่แก้ไขต่อได้ทันที
```
