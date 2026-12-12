# Morning Sales Brief Bot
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
คัดลอกไฟล์ตัวอย่างแล้วใส่ค่า `GEMINI_API_KEY` (ในไฟล์ `.env`):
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
```

### 4. รันสร้างรายงานประจำวันที่ 7 ธ.ค. 2026
```bash
npm run brief
```
*(ค่าเริ่มต้นของ `--date` ตั้งไว้ที่ `2026-12-07` เพื่อให้รันกับชุดข้อมูลตัวอย่างได้ทันที และสามารถระบุวันอื่นได้ด้วย `-- --date YYYY-MM-DD`)*

ระบบจะสร้างไฟล์ผลลัพธ์ 3 ไฟล์ในโฟลเดอร์ `output/`:
- **`output/brief-2026-12-07.md`** — สรุป (5 bullets + ข้อควรระวัง 1 ข้อ อ่านจบใน 30 วินาที)
- **`output/metrics-2026-12-07.json`** — ตัวเลขที่โค้ดคำนวณทั้งหมด (Core + Supporting) พร้อมหลักฐาน Number Guard
- **`output/normalized-orders.csv`** — ตารางรวมออเดอร์ที่ทำความสะอาดแล้วทุกวันจากทั้ง 3 ไฟล์ก่อนกรองวัน (UTF-8 BOM เปิดใน Excel แล้ว Filter `order_date = 2026-12-07` และ `sales_category = valid` เพื่อทวนยอดขายรายวันได้ทันที)

### คำสั่งอื่นๆ ที่รองรับ
```bash
# รันโดยระบุวันอื่น (YYYY-MM-DD) — ระบบจะเทียบกับวันก่อนหน้าให้อัตโนมัติ
npm run brief -- --date 2026-12-06

# รันแบบไม่เรียก AI (ใช้สรุป brief-YYYY-MM-DD.md โดยไม่ใช้ ai)
npm run brief -- --no-ai

# โบนัส: บันทึกไฟล์ .md และส่งการ์ดเข้า Lark Webhook
npm run brief -- --send-lark

# รันชุดทดสอบทั้งหมด (11 ไฟล์ / 103 tests) และเช็ก TypeScript
npm run typecheck
npm test
npm run build
```

| Flag | คำอธิบาย |
| :--- | :--- |
| `--date YYYY-MM-DD` | วันที่ต้องการสรุปยอด (ค่าเริ่มต้น `2026-12-07`) เปรียบเทียบกับวันก่อนหน้า |
| `--data-dir <path>` | โฟลเดอร์เก็บไฟล์ CSV ทั้ง 4 ไฟล์ (ค่าเริ่มต้น `./data`) |
| `--output-dir <path>` | โฟลเดอร์ปลายทางสำหรับบันทึก `brief-<date>.md` (ค่าเริ่มต้น `./output`) |
| `--no-ai` | ข้ามการเรียก Gemini API และใช้เทมเพลตสรุปจากโค้ดแทน |
| `--send-lark` | ส่งสรุปแบบ Lark Interactive Card เข้า `LARK_WEBHOOK_URL` |
| `--skip-invalid-rows` | ข้ามแถวที่ข้อมูลเสียหายอัตโนมัติ (เหมาะสำหรับรัน Cron/CI) |
| `--strict-headers` | บังคับให้ล้มเหลวทันทีหากพบคอลัมน์แปลกปลอมใน CSV |
| `--excel-date-order dmy\|mdy` | ระบุลำดับวัน/เดือนเมื่อไฟล์ Shopee/Lazada ถูกเปิดแล้วกด Save ใน Excel |

---

## โครงสร้างโปรเจกต์

```text
src/
├── index.ts                # จุดเริ่มรัน CLI: คุมลำดับการทำงานตั้งแต่โหลดไฟล์จนถึงบันทึกผล
├── types/sales.ts          # นิยาม Type กลาง (NormalizedOrderLine, DayMetrics, SalesBriefPayload)
├── parsers/                # Step 1: ตรวจไฟล์ CSV, เดาแพลตฟอร์มจากหัวตาราง, คลีนและรวมข้อมูล
│   ├── schemaRegistry.ts   # ตารางจับคู่ชื่อคอลัมน์ของ Shopee, Lazada, TikTok, Products
│   ├── csvValidator.ts     # ตรวจนามสกุล .csv, กันไฟล์ไบนารี/Excel, ตรวจ UTF-8 และหัวตารางซ้ำ
│   ├── datasetDetector.ts  # ระบุไฟล์แต่ละแพลตฟอร์มจากเนื้อหาหัวตาราง (ไม่ยึดติดชื่อไฟล์)
│   ├── normalizers.ts      # แปลงวันที่ พ.ศ.→ค.ศ., SKU มาตรฐาน, ราคา ฿ และสถานะ 5 ระดับ
│   ├── rowValidation.ts    # ตรวจข้อมูลทีละแถวและแยกแถวเสียออก (Quarantine pattern)
│   ├── productsParser.ts   # อ่าน products.csv เป็นตารางเทียบ SKU → ชื่อสินค้ามาตรฐาน
│   ├── shopeeParser.ts     # Shopee: ลบแถวซ้ำจาก export bug + เช็ก Quantity × Deal Price
│   ├── lazadaParser.ts     # Lazada: 1 แถว = 1 ชิ้น (ห้ามลบแถวซ้ำ)
│   └── tiktokParser.ts     # TikTok Shop: วันที่ พ.ศ. + ราคาติดสัญลักษณ์ ฿
├── metrics/
│   └── calculator.ts       # Step 2: คำนวณตัวเลขทั้งหมดตามนิยามโจทย์แบบ deterministic 100%
├── ai/                     # Step 3: ส่ง JSON ตัวเลขให้ Gemini + ตรวจสอบกัน AI แต่งตัวเลข
│   ├── promptBuilder.ts    # สร้าง AiPromptContext และ System/User Prompt คุมกฎเหล็ก
│   ├── geminiClient.ts     # เรียก Gemini Structured JSON API + retry + fallback
│   ├── numberGuard.ts      # ดึงตัวเลขทุกตัวในคำตอบ AI มาเช็กย้อนกลับกับ JSON จากโค้ด 100%
│   └── fallbackBrief.ts    # เทมเพลตสำรองภาษาไทยจากโค้ดเมื่อไม่มี API Key หรือ API ล่ม
└── output/                 # Step 4: แสดงผล terminal, สร้างไฟล์ Markdown และส่ง Lark
    ├── markdownReport.ts   # สร้าง brief-<date>.md (อ่านจบใน 30 วิ), metrics-<date>.json และ normalized-orders.csv (เปิดใน Excel ได้)
    ├── larkWebhook.ts      # ส่ง Lark Interactive Card ผ่าน Webhook (โบนัส)
    └── cliMessages.ts      # แปลข้อความแจ้งเตือนและ error เป็นภาษาไทยที่แก้ไขต่อได้ทันที
```

---

## เหตุผลในการออกแบบ (Design Decisions)

1. **จัดการกับดักในข้อมูลจริงครบทุกจุด:**
   - **กรองวันที่สั่งซื้ออย่างเคร่งครัด:** ไฟล์ข้อมูลจริงมีออเดอร์วันที่ `2026-12-05` และ `2026-12-08` ปนอยู่ ระบบแปลงวันที่เป็นเวลาไทยตรงๆ (ไม่ shift timezone) และกรองเอาเฉพาะ `2026-12-07` สำหรับยอดวันนี้ และ `2026-12-06` เฉพาะเทียบเมื่อวาน
   - **Shopee vs Lazada:** Shopee ลบแถวที่ซ้ำกันทุกคอลัมน์ (export bug 4 แถว) ส่วน Lazada **ไม่ลบ** เพราะ 1 แถวคือ 1 ชิ้น และนับจำนวนออเดอร์แบบไม่ซ้ำด้วย `orderId`
   - **SKU และสถานะมาตรฐาน:** ลบขีด/เว้นวรรค/ตัวพิมพ์เล็ก (`GC-0640`, `ss0800 `, `BT 0750`) เพื่อเทียบกับ `products.csv` และรวมสถานะ 3 แพลตฟอร์มเป็นกลุ่ม `valid` / `cancelled` / `returned` โดยแยกยอดยกเลิกกับคืนสินค้าชัดเจน
2. **Core Metrics + Supporting Breakdown (ทุกตัวคำนวณจากโค้ด):**
   - ตัวเลขหลักยึดตาม 7 นิยามของโจทย์ 100% โดย Bullet 1 รายงานยอดขายรวมและ % เปลี่ยนแปลงเทียบเมื่อวานแบบตรงไปตรงมา
   - **Watch-out แบบจัดอันดับตามสถิติ (Rank-based, ไม่ตั้งเกณฑ์ตายตัว):** เนื่องจากชุดข้อมูลตัวอย่างมีเพียง 2 วันเต็ม (ยังไม่เพียงพอสำหรับคำนวณ rolling baseline / z-score) และแต่ละธุรกิจมีเกณฑ์ความเสี่ยงต่างกัน โค้ดจึงจัดอันดับความเปลี่ยนแปลงในทิศทางลบที่ใหญ่ที่สุดเทียบเมื่อวาน (`watchOutSignals` สูงสุด 2 อันดับ เช่น วันที่ 7 ธ.ค. คือออเดอร์คืนสินค้ารวม `+133.33%` และยอดขาย Lazada `-40.66%`) แล้วส่งให้ AI เรียบเรียงเป็นข้อเท็จจริงตรงไปตรงมา โดยไม่เดาสาเหตุ (เช่น คุณภาพสินค้า/ขนส่ง) และไม่สั่งงานแทนเจ้าของธุรกิจ *(ในระบบจริงที่มีข้อมูลย้อนหลัง 14–30 วัน สามารถต่อยอดเป็น rolling baseline หรือ threshold ที่ตั้งค่าตามแต่ละธุรกิจได้)*
   - แยกไฟล์ผลลัพธ์ชัดเจนระหว่าง `brief-2026-12-07.md` (สั้น กระชับ อ่านจบใน 30 วินาทีสำหรับผู้จัดการ), `metrics-2026-12-07.json` (Source of Truth + ผล Number Guard สำหรับผู้ตรวจ) และ `normalized-orders.csv` (ตารางรวมข้อมูลสะอาดที่ดับเบิลคลิกเปิดใน Excel ได้ทันที)
3. **Zero-Hallucination Guardrail (`numberGuard.ts`):**
   - บังคับ Gemini ตอบเป็น Structured JSON (`responseSchema`: 5 bullets + 1 watchOut, `temperature: 0.2`)
   - หลังได้คำตอบ โค้ดจะดึงตัวเลขทุกตัวในข้อความมาเทียบกับ whitelist จาก JSON ที่โค้ดคำนวณ (หลัง mask ชื่อสินค้าที่มีตัวเลข เช่น `750 ml`, `5 pcs`) หากพบตัวเลขแปลกปลอมจะสั่ง retry พร้อมแจ้งเลขที่ผิด และหากยังไม่ผ่านหรือ API ขัดข้องจะสลับใช้ `fallbackBrief.ts` เพื่อให้ระบบทำงานต่อได้เสมอ
