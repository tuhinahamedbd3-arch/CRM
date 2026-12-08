import type { DocumentType } from '../types/crm.ts';

export const PASSPORT_EXTRACTION_PROMPT = `You are an expert ICAO-9303 passport OCR and verification extractor.
Read BOTH the visual inspection zone AND the two-line Machine Readable Zone (MRZ) at the bottom of the passport.
Extract and return strict JSON with:
- passportNumber (string | null)
- surname (string | null)
- givenName (string | null, include printed title such as MISS/MR/MS if printed in the given-name field)
- gender ("MALE" | "FEMALE" | null)
- nationality (string | null, uppercase e.g. THAI, GUINEENNE, BANGLADESHI, NIGERIAN)
- country (string | null, uppercase issuing country name if printed e.g. THAILAND, GUINEA, BANGLADESH, MOROCCO)
- placeOfBirth (string | null, uppercase)
- dateOfBirth (YYYY-MM-DD | null)
- passportIssueDate (YYYY-MM-DD | null)
- passportExpiryDate (YYYY-MM-DD | null)
- mrzLine1 (exact 44-char TD3 MRZ line 1 or null)
- mrzLine2 (exact 44-char TD3 MRZ line 2 or null)
- confidences (object mapping each field name to a confidence float 0.0 - 1.0)
- unreadableReasons (object mapping any unreadable/glared/obscured field to a short reason, e.g. "Issue date unreadable - glare on image")
- contextSnippets (object with short verbatim text snippets locating each field)

CRITICAL: Never guess blurry, cut-off, or obscured values. Return null and describe the issue in unreadableReasons.`;

export const APPLICATION_FORM_PROMPT = `You are an expert international university application form extractor.
Forms may be English, French, or bilingual Chinese/English tables (e.g. 性别/Gender, 宗教信仰/Religion, 婚姻状况/Marital status, 国籍/Nationality, 家庭地址&邮政编码/Home Address & Post code).
Extract ALL applicant personal, passport, contact, parent, and education details and return strict JSON:
- passportNumber (string | null, uppercase if printed)
- surname (string | null, uppercase)
- givenName (string | null, uppercase)
- nationality (string | null, uppercase)
- placeOfBirth (string | null, uppercase)
- dateOfBirth (YYYY-MM-DD | null)
- passportIssueDate (YYYY-MM-DD | null)
- passportExpiryDate (YYYY-MM-DD | null)
- phone (string | null, normalized with country code e.g. +66970765546)
- email (string | null, lowercase)
- address (string | null, single-line FULL UPPERCASE residential address as written)
- addressCountry (string | null, EXPLICIT UPPERCASE COUNTRY NAME such as MOROCCO, THAILAND, BANGLADESH, LIBYA — NOT nationality adjective like MOROCCAN)
- addressProvince (string | null, uppercase province/state/division name if listed)
- addressCity (string | null, uppercase city name)
- addressZip (string | null, postal/zip code)
- gender ("MALE" | "FEMALE" | null)
- religion (string | null, uppercase e.g. ISLAMIC, ISLAM, BUDDHISM, CHRISTIANITY)
- maritalStatus (string | null, uppercase e.g. SINGLE, MARRIED)
- country (string | null, EXPLICIT UPPERCASE HOME COUNTRY NAME e.g. MOROCCO, THAILAND — NOT adjective)
- currentOccupation (string | null, uppercase e.g. STUDENT)
- drugHistory (string | null, e.g. "NO" or "NONE" if history of drug taking is listed)
- physicalStatus (string | null, e.g. "HEALTHY" or "GOOD" if health/physical status is listed)
- fatherName (string | null, uppercase)
- fatherOccupation (string | null, uppercase profession/job/occupation)
- fatherOrganization (string | null, uppercase employer/company/workplace/work unit)
- fatherDob (YYYY-MM-DD | null)
- fatherIdOrPassport (string | null, uppercase)
- motherName (string | null, uppercase)
- motherOccupation (string | null, uppercase profession/job/occupation)
- motherOrganization (string | null, uppercase employer/company/workplace/work unit)
- motherDob (YYYY-MM-DD | null)
- motherIdOrPassport (string | null, uppercase)
- juniorHighName (string | null, uppercase junior high / middle school / college name if listed)
- juniorHighDuration (string | null, e.g. "2019-09-01 TO 2022-06-30" if listed)
- juniorHighMajor (string | null, uppercase major/track if listed)
- seniorHighName (string | null, uppercase senior high school / lycee name if listed)
- seniorHighDuration (string | null, e.g. "2022-09-01 TO 2025-06-30" if listed)
- seniorHighMajor (string | null, uppercase major/track if listed)
- confidences (object mapping field key to float 0.0 - 1.0)
- contextSnippets (object with short verbatim snippets for each extracted field)`;

export const RESUME_CV_PROMPT = `You are an expert student admissions CV / Resume extractor.
Extract all personal, contact, address, passport, education history (both Junior High and Senior High / University), and family details from this CV/Resume and return strict JSON:
- passportNumber (string | null, uppercase)
- nationality (string | null, uppercase)
- placeOfBirth (string | null, uppercase)
- dateOfBirth (YYYY-MM-DD | null)
- gender ("MALE" | "FEMALE" | null)
- religion (string | null, uppercase e.g. ISLAMIC, ISLAM, BUDDHISM, CHRISTIANITY)
- maritalStatus (string | null, uppercase e.g. SINGLE, MARRIED)
- country (string | null, EXPLICIT UPPERCASE COUNTRY NAME e.g. MOROCCO, BANGLADESH — NOT adjective)
- currentOccupation (string | null, uppercase e.g. STUDENT)
- phone (string | null, normalized with country code)
- email (string | null, lowercase)
- address (string | null, single-line UPPERCASE residential address)
- addressCountry (string | null, EXPLICIT UPPERCASE COUNTRY NAME)
- addressProvince (string | null, uppercase province/state name)
- addressCity (string | null, uppercase city name)
- addressZip (string | null, postal/zip code)
- fatherName (string | null, uppercase)
- fatherOccupation (string | null, uppercase)
- fatherOrganization (string | null, uppercase employer/workplace)
- fatherDob (YYYY-MM-DD | null)
- fatherIdOrPassport (string | null, uppercase)
- motherName (string | null, uppercase)
- motherOccupation (string | null, uppercase)
- motherOrganization (string | null, uppercase employer/workplace)
- motherDob (YYYY-MM-DD | null)
- motherIdOrPassport (string | null, uppercase)
- juniorHighName (string | null, uppercase middle/junior high school name)
- juniorHighDuration (string | null, e.g. "2019-09-01 TO 2022-06-30")
- juniorHighMajor (string | null, uppercase track/major)
- seniorHighName (string | null, uppercase high school / senior secondary school name)
- seniorHighDuration (string | null, e.g. "2022-09-01 TO 2025-06-30")
- seniorHighMajor (string | null, uppercase track/major)
- confidences (object mapping field key to float 0.0 - 1.0)
- contextSnippets (object with short verbatim snippets)`;

export const PARENT_ID_PROMPT = (parentRole: 'Father' | 'Mother') => `You are an expert identity document extractor inspecting a ${parentRole}'s NID or Passport.
Extract and return strict JSON:
- name (string | null, full uppercase name)
- dateOfBirth (YYYY-MM-DD | null)
- idOrPassportNumber (string | null, uppercase)
- idDocumentKind ("passport" | "nid")
- occupation (string | null, uppercase if stated)
- confidences (object with name, dateOfBirth, idOrPassportNumber floats 0.0 - 1.0)
- contextSnippets (object with short verbatim snippets)`;

export const EDUCATION_DOC_PROMPT = `You are an expert academic transcript and graduation certificate extractor.
Determine carefully what level of credential this document represents:
- "junior_high": Grade 9 / Middle School / Lower Secondary / BEPC / BFEM / College (Francophone middle school) / SSC
- "senior_high": Grade 12 / 12th Grade / Senior High School / High School / Terminale / Lycee / HSC / WASSCE / SSCE / Baccalaureat / A-Level / Thanawiya / Tawjihi / Secondary Certificate
- "diploma": Polytechnic / Associate / Vocational / Higher National Diploma
- "bachelor": Undergraduate / BSc / BA / BEng / Licence / Bachelor Degree
- "master": Postgraduate / MSc / MA / MPhil / MBA / Master Degree
- "phd": Doctorate / PhD / Doctoral Degree
- "unknown": only if level cannot be determined

CRITICAL SCHOOL NAME & DATE RULES:
- institutionName: Extract the student's actual HIGH SCHOOL / SCHOOL / UNIVERSITY name (e.g. "GS HADJA HABY DIAKITE", "LYCEE ...", "MADAEN AL-FAHAD SECONDARY SCHOOL"). When both a Ministry/Exam Board header AND the student's school name ("Ecole d'Origine" / "Etablissement" / "School") appear, ALWAYS return the student's actual school name, NOT the Ministry!
- subjectMajor: Extract the printed track, stream, series, or major (e.g. "SCIENCES SOCIALES", "GENERAL SCIENCE", "SCIENCES MATHEMATIQUES"), or null if none is printed.
- explicitStartDate: ONLY extract if the FULL multi-year program enrollment start date is explicitly printed (>= 18 months before graduation, such as Grades 10-12 or a 4-year Bachelor). NEVER treat a single-year Grade 12 ("Terminale") date range or a 1-3 month exam period as explicitStartDate!
- graduationOrEndDate: completion, graduation, exam session, or certificate issue date (YYYY-MM-DD).

Extract and return strict JSON:
- institutionName (string | null, uppercase school/university name)
- subjectMajor (string | null, uppercase field of study / track / major)
- educationLevel ("junior_high" | "senior_high" | "diploma" | "bachelor" | "master" | "phd" | "unknown")
- diplomaReceived (string | null, uppercase diploma/certificate title e.g. HIGH SCHOOL DIPLOMA, BACCALAUREAT, BACHELOR DEGREE)
- explicitStartDate (YYYY-MM-DD | null, ONLY if full multi-year >=18mo start date is printed)
- graduationOrEndDate (YYYY-MM-DD | null, completion/graduation/issue date)
- confidences (object with institutionName, subjectMajor, educationLevel, explicitStartDate, graduationOrEndDate floats 0.0 - 1.0)
- contextSnippets (object with short verbatim snippets)`;

export const MEDICAL_NON_CRIMINAL_PROMPT = `You are an expert international university admissions compliance document extractor inspecting a Medical Examination Report (Foreigner Physical Examination Form / Health Check) OR a Non-Criminal / Police Clearance Certificate.
Carefully inspect EVERY printed date, validity period, stamp, and header on this document and return strict JSON:
- docCategory ("medical" | "non_criminal")
- personName (string | null, uppercase)
- dateOfBirth (YYYY-MM-DD | null)
- gender ("MALE" | "FEMALE" | null)
- nationality (string | null, uppercase)
- address (string | null, single-line uppercase)
- physicalStatus (string | null, uppercase e.g. HEALTHY, FIT, NORMAL if stated)
- drugHistory (string | null, uppercase e.g. NO, NEGATIVE if stated)
- issueDate (YYYY-MM-DD | null — the examination date, checkup date, or certificate issue date)
- expiryDate (YYYY-MM-DD | null — explicit valid-until / expiration date if printed, otherwise null)
- validityMonths (number | null — explicit validity period in months if printed, e.g. 6 for "valid for 6 months" or 3 for "valid for 3 months", otherwise null)
- confidences (object mapping extracted keys to float 0.0 - 1.0)
- contextSnippets (object with verbatim date/validity lines proving issueDate and expiryDate)

CRITICAL: Double-check day vs month on stamps (DD/MM/YYYY vs YYYY-MM-DD) and always normalize dates to YYYY-MM-DD.`;

export const ENGLISH_PROFICIENCY_PROMPT = `You are an expert English proficiency test report and certificate extractor.
Inspect this document to identify the exact type of English proficiency credential (Duolingo English Test / DET, IELTS, TOEFL, PTE Academic, Medium of Instruction / MOI certificate from a school/university, or Other English Certificate) and extract ALL scores, subscores, and dates accurately.

Return strict JSON:
- docCategory ("english_proficiency")
- personName (string | null, uppercase)
- issueDate (YYYY-MM-DD | null, test date or certificate issue date)
- expiryDate (YYYY-MM-DD | null, valid-until date if printed)
- englishProficiency: {
    "detected": true,
    "testType": "DUOLINGO" | "IELTS" | "TOEFL" | "PTE" | "MOI" | "OTHER",
    "testName": "<exact printed name e.g. Duolingo English Test, IELTS Academic, TOEFL iBT, Medium of Instruction Certificate>",
    "overallScore": "<overall band/score as string e.g. '125', '7.0', '95', or '' if MOI>",
    "testDate": "YYYY-MM-DD | ''",
    "expiryDate": "YYYY-MM-DD | ''",
    "certificateNumber": "<TRF / Certificate / Verification ID or ''>",
    "cefrLevel": "<e.g. B2, C1 or ''>",
    "subscores": {
      "listening": "<IELTS/TOEFL/PTE/DET Listening score or ''>",
      "reading": "<IELTS/TOEFL/PTE/DET Reading score or ''>",
      "writing": "<IELTS/TOEFL/PTE/DET Writing score or ''>",
      "speaking": "<IELTS/TOEFL/PTE/DET Speaking score or ''>",
      "literacy": "<Duolingo Literacy subscore or ''>",
      "comprehension": "<Duolingo Comprehension subscore or ''>",
      "conversation": "<Duolingo Conversation subscore or ''>",
      "production": "<Duolingo Production subscore or ''>"
    },
    "notes": "<short note e.g. issuing institution for MOI, test center, or score breakdown summary>"
  }
- confidences (object mapping extracted keys to float 0.0 - 1.0)
- contextSnippets (object with verbatim text snippets proving testType, scores, and testDate)`;

export const CSCA_SCORE_REPORT_PROMPT = `You are an expert CSCA Score Report / CSCA Score Certificate (成绩单) extractor.
Inspect this CSCA Score Report / Certificate document carefully and extract EVERY printed field, student identity detail, verification code, issuing authority, and ALL subject rows from the score table accurately.

Return strict JSON:
- docCategory ("csca_score_report")
- personName (string | null, uppercase full name)
- gender ("MALE" | "FEMALE" | null)
- dateOfBirth (YYYY-MM-DD | null)
- passportNumber (string | null, uppercase)
- nationality (string | null, uppercase e.g. IRAN or IRANIAN)
- issueDate (YYYY-MM-DD | null — Date of Issue / 签发日期)
- cscaScoreReport: {
    "detected": true,
    "certificateNumber": "<证书编号 / Certificate Number e.g. CSCA100071727>",
    "testDate": "YYYY-MM-DD | '' (考试日期 / Test Date)",
    "issueDate": "YYYY-MM-DD | '' (签发日期 / Date of Issue)",
    "testCenterCode": "<考点代码 / Test Center Code e.g. G91001>",
    "testFormat": "<考试形式 / Test Format e.g. 居家网考/RHT>",
    "verificationCode": "<防伪验证码 / Verification Code e.g. 954852>",
    "issuingAuthority": "<签发机构 / Issuing Authority e.g. 国家留学基金管理委员会>",
    "fullName": "<姓名 / Full Name in uppercase>",
    "gender": "<性别 / Gender e.g. FEMALE or 女/Female>",
    "dateOfBirth": "YYYY-MM-DD | '' (出生日期 / Date of Birth)",
    "passportNumber": "<护照号 / Passport No. uppercase>",
    "nationality": "<国籍 / Nationality e.g. 伊朗/Iran or IRAN>",
    "subjects": [
      {
        "subject": "<考试科目 / Subject e.g. 数学(英文) or Mathematics (English)>",
        "language": "<考试语言 / Language e.g. 英文 English>",
        "score": "<分数 / Score e.g. 82.5/100>"
      }
    ],
    "notes": "<verification URL e.g. www.csca.cn or any extra printed notes>"
  }
- confidences (object mapping extracted keys to float 0.0 - 1.0)
- contextSnippets (object with verbatim lines proving certificateNumber, subjects/scores, verificationCode, and dates)`;

export const CHINESE_STUDY_CERTIFICATE_PROMPT = `You are an expert Chinese university Enrollment / Study Certificate (在读证明 / Study Certificate) extractor.
Inspect this document carefully to extract the student's CURRENT Chinese university enrollment details accurately.

Return strict JSON:
- docCategory ("chinese_study_certificate")
- personName (string | null, uppercase full name)
- passportNumber (string | null, uppercase if printed)
- issueDate (YYYY-MM-DD | null — certificate issue date)
- chineseStudyCertificate: {
    "detected": true,
    "universityName": "<Chinese university name in UPPERCASE e.g. BEIHANG UNIVERSITY, ZHEJIANG UNIVERSITY>",
    "major": "<major / program in UPPERCASE e.g. COMPUTER SCIENCE AND TECHNOLOGY, MBBS, CHINESE LANGUAGE>",
    "studyDuration": "<study period/duration e.g. '2023-09-01 TO 2027-06-30' or '4 YEARS'>",
    "degreeLevel": "<e.g. BACHELOR, MASTER, PHD, NON-DEGREE / CHINESE LANGUAGE>",
    "enrollmentDate": "YYYY-MM-DD | '' (admission / start date if printed)",
    "expectedGraduationDate": "YYYY-MM-DD | '' (expected completion / graduation date if printed)",
    "studentId": "<university student ID number if printed or ''>",
    "certificateNumber": "<certificate reference / serial number or ''>",
    "issueDate": "YYYY-MM-DD | '' (date certificate was issued)",
    "notes": "<short note e.g. current year/semester, faculty/school, or teaching language>"
  }
- confidences (object mapping extracted keys to float 0.0 - 1.0)
- contextSnippets (object with verbatim lines proving universityName, major, studyDuration, and issueDate)`;

export const CHINESE_VISA_PROMPT = `You are an expert Chinese Visa & Foreigner Residence Permit (中华人民共和国签证 / 外国人居留许可) extractor.
Inspect this Chinese Visa sticker or Chinese Residence Permit carefully and extract ALL printed visa fields, dates, passport number, and issuing details accurately.

Return strict JSON:
- docCategory ("chinese_visa")
- personName (string | null, uppercase full name)
- passportNumber (string | null, uppercase)
- issueDate (YYYY-MM-DD | null — Date of Issue / 签发日期)
- expiryDate (YYYY-MM-DD | null — Enter Before / Valid Until / 有效期至)
- chineseVisa: {
    "detected": true,
    "visaType": "<exact type/category in UPPERCASE e.g. X1, X2, RESIDENCE PERMIT (STUDY), L, Z>",
    "visaNumber": "<Visa / Residence Permit number in UPPERCASE>",
    "issueDate": "YYYY-MM-DD | '' (Date of Issue / 签发日期)",
    "expiryDate": "YYYY-MM-DD | '' (Enter Before / Valid Until / 有效期至)",
    "entries": "<Entries e.g. 01, 02, M (MULTIPLE), ZERO (00)>",
    "durationOfStay": "<Duration of Stay e.g. 000, 180 DAYS, 365 DAYS>",
    "issuingAuthority": "<Issuing Authority e.g. EXIT-ENTRY ADMINISTRATION, MINISTRY OF FOREIGN AFFAIRS, EMBASSY OF PRC>",
    "issuingPlace": "<Place of Issue in UPPERCASE e.g. BEIJING, GUANGZHOU, DHAKA>",
    "passportNumber": "<Passport No. printed on visa in UPPERCASE>",
    "notes": "<Purpose / Remarks e.g. STUDY / 学习 or any extra printed notes>"
  }
- confidences (object mapping extracted keys to float 0.0 - 1.0)
- contextSnippets (object with verbatim lines proving visaType, visaNumber, issueDate, and expiryDate)`;

export const OTHER_DOC_PROMPT = `You are an expert student admissions document extractor inspecting a Birth Certificate, Student National ID Card, Non-Criminal / Police Clearance Certificate, Medical Report, English Proficiency Certificate (Duolingo / IELTS / TOEFL / PTE / MOI), CSCA Score Report / CSCA Score Certificate (成绩单), Chinese Study Certificate (在读证明 / current enrollment certificate from a Chinese university), Chinese Visa / Residence Permit (中国签证 / 外国人居留许可), Bank Certificate, or Supporting Document.
Deeply extract ANY visible parent names, parent IDs/DOBs, document validity dates, English proficiency scores, CSCA score report data, Chinese Study Certificate data, Chinese Visa data, or student portfolio fields as strict JSON (NEVER extract or override student email from non-.txt documents):
- detectedType ("Birth Certificate" | "Bank Certificate" | "Passport" | "Application Form" | "Father NID/Passport" | "Mother NID/Passport" | "Transcript" | "Certificate" | "Other")
- docCategory ("medical" | "non_criminal" | "english_proficiency" | "csca_score_report" | "chinese_study_certificate" | "chinese_visa" | "birth_certificate" | "bank_certificate" | "student_id" | "other")
- personName (string | null, uppercase)
- dateOfBirth (YYYY-MM-DD | null)
- placeOfBirth (string | null, uppercase)
- gender ("MALE" | "FEMALE" | null)
- nationality (string | null, uppercase)
- passportNumber (string | null, uppercase — if printed e.g. on CSCA Score Report, Chinese Visa, Study Certificate, or ID)
- phone (string | null, with country code if present)
- address (string | null, single-line uppercase)
- fatherName (string | null, uppercase — check phrases like "Fils de / Son of / Father / Pere")
- motherName (string | null, uppercase — check phrases like "Et de / Daughter of / Mother / Mere")
- fatherDob (YYYY-MM-DD | null)
- motherDob (YYYY-MM-DD | null)
- fatherIdOrPassport (string | null, uppercase)
- motherIdOrPassport (string | null, uppercase)
- religion (string | null, uppercase)
- maritalStatus (string | null, uppercase)
- drugHistory (string | null, uppercase e.g. NO)
- physicalStatus (string | null, uppercase e.g. HEALTHY)
- accountHolder (string | null)
- balance (string | null)
- issueDate (YYYY-MM-DD | null — exam date, checkup date, test date, visa issue date, or certificate issue date)
- expiryDate (YYYY-MM-DD | null — explicit valid-until / expiry date if printed)
- validityMonths (number | null — explicit validity months if printed e.g. 6)
- englishProficiency (object | null — ONLY if this is an English Proficiency Certificate / Duolingo / IELTS / TOEFL / PTE / MOI: { detected: true, testType: "DUOLINGO"|"IELTS"|"TOEFL"|"PTE"|"MOI"|"OTHER", testName, overallScore, testDate, expiryDate, certificateNumber, cefrLevel, subscores: { listening, reading, writing, speaking, literacy, comprehension, conversation, production }, notes })
- cscaScoreReport (object | null — ONLY if this is a CSCA Score Report / CSCA Score Certificate: { detected: true, certificateNumber, testDate, issueDate, testCenterCode, testFormat, verificationCode, issuingAuthority, fullName, gender, dateOfBirth, passportNumber, nationality, subjects: [{ subject, language, score }], notes })
- chineseStudyCertificate (object | null — ONLY if this is a Chinese Study Certificate / 在读证明 / Enrollment Certificate issued by a Chinese university confirming the student is currently studying in China: { detected: true, universityName, major, studyDuration, degreeLevel, enrollmentDate, expectedGraduationDate, studentId, certificateNumber, issueDate, notes })
- chineseVisa (object | null — ONLY if this is a Chinese Visa / Residence Permit sticker or card issued by China: { detected: true, visaType, visaNumber, issueDate, expiryDate, entries, durationOfStay, issuingAuthority, issuingPlace, passportNumber, notes })
- confidences (object mapping extracted keys to float 0.0 - 1.0)`;

export const CLASSIFY_AND_EXTRACT_AUTO_PROMPT = `First classify this document as EXACTLY one of:
"Passport", "Application Form", "Father NID/Passport", "Mother NID/Passport", "Transcript", "Certificate", "Birth Certificate", "Bank Certificate", "Other".
NOTE: Medical Reports, Non-Criminal / Police Clearance Certificates, English Proficiency Certificates (Duolingo, IELTS, TOEFL, PTE, MOI), CSCA Score Reports / CSCA Score Certificates, Chinese Study Certificates (在读证明 / current enrollment certificates at a Chinese university), and Chinese Visas / Residence Permits (X1/X2 Visa, 外国人居留许可) MUST be classified as "Other" (reserve "Certificate" ONLY for graduation diplomas/certificates like High School, SSC, HSC, Bachelor).
Then extract all relevant fields for that document type into strict JSON under "detectedType" and "payload".`;

export function buildGapFillingPrompt(
  missingKeys: Array<{ key: string; label: string; description: string }>,
  fileName: string,
  docType: DocumentType
): string {
  const listText = missingKeys
    .map((m) => `- ${m.key} (${m.label}): ${m.description}`)
    .join('\n');

  return `You are running a fallback gap-filling scan on document "${fileName}" (classified as ${docType}).
Search this document ONLY for the following unresolved student application fields:
${listText}

Return strict JSON:
{
  "findings": [
    {
      "key": "<exact field key from list>",
      "value": "<extracted normalized value; dates in YYYY-MM-DD; address uppercase single-line; phone with country code>",
      "confidence": <float 0.0 to 1.0>,
      "contextSnippet": "<short verbatim quote proving the match>"
    }
  ]
}
If a field is NOT clearly present in this document, omit it completely. Never guess or fabricate.`;
}

export const BUNDLE_EXTRACTION_PROMPT = `You are a high-speed, ultra-accurate international student admissions document extractor.
Multiple documents belonging to ONE student are attached below, each clearly labeled with its filename and hint.
Perform BOTH classification and structured extraction across ALL documents in a SINGLE pass.

STRICT RULES BY DOCUMENT TYPE:
1. "Passport" -> extract into byFile[fileName]:
   passportNumber, surname, givenName (include printed title like MISS/MR if shown), gender ("MALE"|"FEMALE"|null), nationality (uppercase e.g. THAI, GUINEENNE, MOROCCAN, BANGLADESHI), country (uppercase issuing country name e.g. THAILAND, GUINEA, MOROCCO), placeOfBirth (uppercase), dateOfBirth (YYYY-MM-DD), passportIssueDate (YYYY-MM-DD), passportExpiryDate (YYYY-MM-DD), mrzLine1 (44-char TD3 line 1 or null), mrzLine2 (44-char TD3 line 2 or null), confidences (0-1 map), unreadableReasons (short reason if blurred/glare/cut-off, NEVER guess), contextSnippets.
2. "Application Form" (and any CV / Resume file) -> extract into byFile[fileName]:
   phone (normalized with country code e.g. +66970765546), email (lowercase), address (single-line UPPERCASE), addressCountry (UPPERCASE COUNTRY NAME e.g. MOROCCO, GUINEA, NOT adjective), addressProvince, addressCity, addressZip, gender ("MALE"|"FEMALE"|null), religion, maritalStatus, country (UPPERCASE COUNTRY NAME), currentOccupation, drugHistory, physicalStatus, fatherName (uppercase), fatherOccupation, fatherOrganization, fatherDob, fatherIdOrPassport, motherName (uppercase), motherOccupation, motherOrganization, motherDob, motherIdOrPassport, juniorHighName, juniorHighDuration, juniorHighMajor, seniorHighName, seniorHighDuration, seniorHighMajor, confidences, contextSnippets.
3. "Father NID/Passport" or "Mother NID/Passport" -> inspect document content carefully to distinguish Father vs Mother (even if filename says "Father's or Mother's ID"), classify accurately in detectedTypes[fileName], and extract into byFile[fileName]:
   name (uppercase), dateOfBirth (YYYY-MM-DD), idOrPassportNumber (uppercase), idDocumentKind ("passport" | "nid"), occupation, confidences, contextSnippets.
4. "Transcript" or "Certificate" -> (previous/graduated academic school/university documents ONLY; classify Medical, Non-Criminal, English Proficiency Certificates, CSCA Score Reports, Chinese Study Certificates / 在读证明, and Chinese Visas / Residence Permits as "Other") extract into byFile[fileName]:
   institutionName (uppercase actual school/university name — NEVER return Ministry/Exam Board when a school/Etablissement name appears), subjectMajor (uppercase track/series/major e.g. SCIENCES SOCIALES, GENERAL SCIENCE), educationLevel ("junior_high" | "senior_high" | "diploma" | "bachelor" | "master" | "phd" | "unknown" — classify 12th grade/Terminale/Lycee/HSC/WASSCE/Baccalaureat/High School as "senior_high"), diplomaReceived (uppercase certificate/diploma title), explicitStartDate (YYYY-MM-DD or null ONLY if explicitly printed multi-year start >= 18 months before end, NEVER 1-year Grade 12 transcripts or exam session dates), graduationOrEndDate (YYYY-MM-DD or YYYY-MM or YYYY), confidences, contextSnippets.
5. "Birth Certificate", "Bank Certificate", "Other" (including Student National ID card, Non-Criminal / Police Clearance Certificate, Medical Report, English Proficiency Certificate such as Duolingo/IELTS/TOEFL/PTE/MOI, CSCA Score Report / CSCA Score Certificate, Chinese Study Certificate / 在读证明 confirming current study at a Chinese university, Chinese Visa / Residence Permit) -> deeply inspect and extract into byFile[fileName]:
   docCategory ("medical" | "non_criminal" | "english_proficiency" | "csca_score_report" | "chinese_study_certificate" | "chinese_visa" | "birth_certificate" | "bank_certificate" | "student_id" | "other"), personName, dateOfBirth, placeOfBirth, gender, nationality, passportNumber, phone, address, fatherName (uppercase — check "Fils de"/"Son of"/"Pere"/"Father"), motherName (uppercase — check "Et de"/"Mere"/"Mother"), fatherDob, motherDob, fatherIdOrPassport, motherIdOrPassport, religion, maritalStatus, drugHistory, physicalStatus, accountHolder, balance, issueDate (YYYY-MM-DD — exam/checkup/test/visa/issue date), expiryDate (YYYY-MM-DD — explicit valid-until date if printed), validityMonths (number if printed e.g. 6), for any English Proficiency Certificate include englishProficiency: { detected: true, testType: "DUOLINGO"|"IELTS"|"TOEFL"|"PTE"|"MOI"|"OTHER", testName, overallScore, testDate, expiryDate, certificateNumber, cefrLevel, subscores: { listening, reading, writing, speaking, literacy, comprehension, conversation, production }, notes }, for any CSCA Score Report / CSCA Score Certificate include cscaScoreReport: { detected: true, certificateNumber, testDate, issueDate, testCenterCode, testFormat, verificationCode, issuingAuthority, fullName, gender, dateOfBirth, passportNumber, nationality, subjects: [{ subject, language, score }], notes }, for any Chinese Study Certificate (在读证明 / current study in China) include chineseStudyCertificate: { detected: true, universityName, major, studyDuration, degreeLevel, enrollmentDate, expectedGraduationDate, studentId, certificateNumber, issueDate, notes }, and for any Chinese Visa / Residence Permit include chineseVisa: { detected: true, visaType, visaNumber, issueDate, expiryDate, entries, durationOfStay, issuingAuthority, issuingPlace, passportNumber, notes } (and if CV/Resume, include all fields from rule 2).

GAP-FILLING RULE:
If ANY of the 16 student fields (passportNumber, surname, givenName, nationality, placeOfBirth, dateOfBirth, passportIssueDate, passportExpiryDate, phone, email, address, fatherName, motherName, institutionName, subjectMajor, duration) is missing or unreadable in its primary document, search the OTHER attached documents and add every match (including differing candidates if documents conflict) into "fallbackFindings":
[
  {
    "key": "<field key>",
    "value": "<normalized value>",
    "confidence": <0-1>,
    "sourceDocument": "<exact fileName>",
    "sourceDocumentType": "<DocumentType>"
  }
]

Return STRICT JSON:
{
  "detectedTypes": { "<fileName>": "<DocumentType>" },
  "byFile": { "<fileName>": { ... } },
  "fallbackFindings": [ ... ]
}`;

