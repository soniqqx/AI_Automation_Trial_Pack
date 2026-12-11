# AI Usage Log (`AI_LOG.md`)

เอกสารนี้บันทึกการใช้ AI ทั้งใน **ระหว่างการพัฒนา (Development)** และ **ภายในตัวโปรแกรม (Runtime)** อย่างโปร่งใส

---

## 1. AI ที่ใช้ระหว่างการพัฒนา

- **เครื่องมือ:** Google Antigravity (Gemini coding assistant)
- **รูปแบบการใช้งาน:** วางแผนแยกเป็น 5 Phases และทำงานทีละ Phase พร้อม commit แยกตามขั้นตอนและเขียนชุดเทสกำกับทุกส่วน
  1. **Phase 1 (Data Inspection & CSV Guard):** ใช้ AI ช่วยวิเคราะห์รูปแบบไฟล์ CSV ทั้ง 4 ไฟล์ (พบแถวซ้ำใน Shopee, 1 แถวต่อชิ้นใน Lazada, ปี พ.ศ. + สัญลักษณ์ `฿` ใน TikTok และออเดอร์วันที่ 5/8 ปนมา) จากนั้นออกแบบ `schemaRegistry`, `csvValidator`, และ `datasetDetector`
  2. **Phase 2 (Parsers & Quarantine):** ใช้ AI ช่วยเขียน parser ของทั้ง 3 แพลตฟอร์ม, normalizer วันที่/SKU/สถานะ และระบบแยกแถวเสีย (`rowValidation`) พร้อมป้องกันกรณีไฟล์ถูกเปิดแล้วกด Save ใน Excel (`--excel-date-order`)
  3. **Phase 3 (Deterministic Metrics Engine):** ใช้ AI ช่วยสร้าง `calculator.ts` และเขียน unit tests (`tests/metrics.test.ts`) เพื่อทวนยอดขาย, ออเดอร์ไม่ซ้ำ, AOV, Top 5, ยกเลิก/คืนสินค้า และเทียบเมื่อวานทั้งกับข้อมูลจำลองและข้อมูลจริง
  4. **Phase 4 (Gemini Client & Number Guard):** ใช้ AI ช่วยออกแบบ Structured JSON prompt (`promptBuilder.ts`), ตัวตรวจสอบตัวเลขย้อนกลับ (`numberGuard.ts`) และเทมเพลตสำรอง (`fallbackBrief.ts`)
  5. **Phase 5 (Markdown Report, Lark Webhook & Docs):** ใช้ AI ช่วยสร้างตัวเขียนรายงาน `output/brief-2026-12-07.md`, โมดูลส่ง Lark Webhook (`larkWebhook.ts`), เอกสาร `README.md` และ integration tests

### จุดที่มนุษย์กำกับ ตรวจสอบ และตัดสินใจปรับเอง
- **กำหนดขอบเขตข้อมูลที่ส่งให้ AI:** ตัดสินใจคงตัวเลขเสริมรายแพลตฟอร์มและส่วนต่าง DoD ที่คำนวณจากโค้ดด้วยนิยามเดียวกัน เพื่อให้ข้อควรระวังชี้จุดผิดปกติจริงได้ (เช่น Lazada ตก `-40.66%` และคืนสินค้าพุ่ง `+133.33%`) พร้อมกำหนดให้แสดงตาราง Source of Truth และผล Number Guard ในไฟล์ `.md` เพื่อไม่ให้สับสนว่า AI คำนวณเลขเอง
- **ตรวจสอบการกรองวัน:** ทวนยืนยันว่าไฟล์จริงมี 4 วัน (`2026-12-05` ถึง `2026-12-08`) และโค้ดตัดวันอื่นออกทั้งหมดโดยไม่เกิดปัญหา timezone shift
- **บังคับเขียน Automated Tests ครบทุกชั้น:** ยืนยันความถูกต้องด้วย `vitest` (11 ไฟล์ / 100 test cases) และ `tsc --noEmit` ก่อน commit ทุกครั้ง
- **ปรับข้อความ error และรายงานให้คนใช้งานจริงเข้าใจได้:** ปรับข้อความแจ้งเตือน CLI เป็นภาษาไทยที่ระบุทั้งสาเหตุและวิธีแก้ (เช่น แจ้งกรณีไฟล์ Excel แปลงวันที่เป็น `/`)

---

## 2. AI ที่ใช้ในตัวโปรแกรม (Runtime)

- **โมเดล:** Google Gemini API (`gemini-3.5-flash-lite` ผ่าน REST endpoint `generateContent`, ปรับเปลี่ยนรุ่นได้ผ่าน `GEMINI_MODEL` ใน `.env` พร้อมระบบ auto-failover ไปยังรุ่นสำรองหากเจอ HTTP 503/429/404)
- **บทบาทของ AI ในระบบ:**
  - **รับเข้า (Input):** เฉพาะ JSON ตัวเลขที่โค้ดคำนวณเสร็จแล้ว (`AiPromptContext`) — ไม่เคยส่ง CSV ดิบให้ AI
  - **ส่งออก (Output):** Structured JSON (`responseMimeType: "application/json"` + `responseSchema`) บังคับโครงสร้าง 5 bullets ภาษาไทย + 1 `watchOut` ที่ `temperature: 0.2`
  - **การป้องกันความผิดพลาด (Guardrails):**
    1. `verifyBriefContent()` ใน `src/ai/numberGuard.ts` ตรวจตัวเลขทุกตัวในข้อความ AI ย้อนกลับไปยัง JSON ของโค้ด 100%
    2. หาก AI ใส่ตัวเลขที่ไม่มีใน JSON หรือโครงสร้างไม่ครบ 5+1 ระบบจะส่ง feedback ให้ Gemini แก้ใหม่อัตโนมัติ (retry)
    3. หาก API ล่ม (เช่น HTTP 503), ไม่ได้ตั้งค่า `GEMINI_API_KEY`, หรือยังไม่ผ่านการตรวจเลข ระบบจะสลับไปใช้ `buildFallbackThaiBrief()` (deterministic template จากโค้ดล้วนๆ) เพื่อรับประกันว่าทีมขายจะได้รายงานที่ตัวเลขถูกต้องทุกเช้า
