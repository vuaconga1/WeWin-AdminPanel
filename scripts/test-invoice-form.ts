import assert from "node:assert/strict";
import { validateInvoice } from "../src/lib/invoice/invoice";
import { validateRegistration } from "../src/lib/invoice/registration";

const validBase = {
  invoiceName: "",
  studentName: "Nguyễn Văn An",
  className: "IELTS 01",
  branch: "Quận 1",
  invoiceContent: "Học phí khóa IELTS tháng 12",
  fullName: "Nguyễn Văn Bình",
  idNumber: "001099012345",
  taxCode: "",
  company: "",
  address: "12 Nguyễn Huệ, phường Bến Nghé, TP.HCM",
  phone: "+84 901 234 567",
  email: "binh@example.com",
};

function main() {
  const missingStudent = validateRegistration({ ...validBase, studentName: "" });
  assert.equal(missingStudent.ok, false);
  if (!missingStudent.ok) assert.equal(missingStudent.errors.studentName?.message, "Vui lòng nhập thông tin này.");

  const cccdOnly = validateRegistration(validBase);
  assert.equal(cccdOnly.ok, true);
  if (cccdOnly.ok) assert.equal(cccdOnly.value.billing.phone, "0901234567");

  const taxOnly = validateRegistration({
    ...validBase,
    idNumber: "",
    taxCode: "0101248141",
    company: "Công ty mẫu",
  });
  assert.equal(taxOnly.ok, true);

  const both = validateRegistration({ ...validBase, taxCode: "0101248141" });
  assert.equal(both.ok, false);
  if (!both.ok) {
    assert.equal(both.errors.idNumber?.message, "Chỉ nhập Căn cước công dân hoặc Mã số thuế, không nhập cả hai.");
  }

  const neither = validateRegistration({ ...validBase, idNumber: "", taxCode: "" });
  assert.equal(neither.ok, false);
  if (!neither.ok) {
    assert.equal(
      neither.errors.idNumber?.message,
      "Nhập Căn cước công dân hoặc Mã số thuế (chỉ một trong hai).",
    );
  }

  const typo = validateInvoice({ ...validBase, email: "abc@gmai.com" });
  assert.equal(typo.ok, false);
  if (!typo.ok) assert.match(typo.errors.email?.message ?? "", /gmail\.com/);

  const landline = validateInvoice({ ...validBase, phone: "0212345678" });
  assert.equal(landline.ok, false);

  const shortPhone = validateInvoice({ ...validBase, phone: "123" });
  assert.equal(shortPhone.ok, false);

  const oneWord = validateInvoice({ ...validBase, fullName: "An" });
  assert.equal(oneWord.ok, false);
  if (!oneWord.ok) {
    assert.equal(oneWord.errors.fullName?.message, "Nhập đầy đủ họ và tên (chỉ gồm chữ cái).");
  }

  console.log("Invoice form validation cases passed.");
}

main();
