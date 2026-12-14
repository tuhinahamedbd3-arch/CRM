import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileDown,
  Key,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { useAuth } from '../lib/authContext';
import { optimizeDocumentFile } from '../utils/imageOptimizer';
import { buildUnifiedFatherSponsorProfile } from '../utils/dateParts';
import {
  evaluateDocumentValidity,
  getTodayIsoDate,
  normalizeChineseStudyCertificateRecord,
  normalizeChineseVisaRecord,
  normalizeCscaScoreReportRecord,
  normalizeEnglishProficiencyRecord,
} from '../utils/docValidity';
import { CrossCheckModal } from './CrossCheckModal';
import { SplitDateBoxes, SplitDurationBoxes } from './SplitDateBoxes';
import {
  buildPortalAutofillUrl,
  downloadApplicationOfflineForm,
  downloadCrmExtensionZip,
  syncPortalAutofillToExtension,
} from '../utils/portalUrl';
import {
  APPLICATION_STATUS_OPTIONS,
  DEFAULT_REFEREE_PROFILE,
  type ApplicationStatus,
  type ChineseStudyCertificateRecord,
  type ChineseVisaRecord,
  type ComplianceDocKind,
  type CscaScoreReportRecord,
  type DocumentValidityRecord,
  type EducationHistoryRow,
  type EnglishProficiencyRecord,
  type EnglishTestType,
  type FamilyMemberRow,
  type FinancialSupportProfile,
  type MajorItem,
  type RefereeProfile,
  type StudentInChinaStatus,
  type StudentPortfolioDetail,
  type UniversityDefaultCredentials,
  type UniversityItem,
} from '../types/crm';

interface StudentDetailPageProps {
  studentId: number;
  onBack: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface PortfolioFormState {
  fullName: string;
  surname: string;
  givenName: string;
  gender: string;
  religion: string;
  maritalStatus: string;
  dateOfBirth: string;
  placeOfBirth: string;
  nationality: string;
  country: string;
  currentOccupation: string;
  drugHistory: string;
  physicalStatus: string;
  address: string;
  addressCountry: string;
  addressProvince: string;
  addressCity: string;
  addressZip: string;
  email: string;
  phone: string;
  passportNumber: string;
  passportIssueDate: string;
  passportExpiryDate: string;
  studentInChina: StudentInChinaStatus;
}

const DEFAULT_EDUCATION_ROWS: EducationHistoryRow[] = [
  { universityName: '', studyDuration: '', major: '', educationStatus: 'SENIOR HIGH', diplomaReceived: '' },
  { universityName: '', studyDuration: '', major: '', educationStatus: 'JUNIOR HIGH', diplomaReceived: '' },
];

const DEFAULT_FAMILY_ROWS: FamilyMemberRow[] = [
  { relation: 'FATHER', name: '', occupation: '', organization: '', dateOfBirth: '', idOrPassportNumber: '', phone: '', email: '', address: '' },
  { relation: 'MOTHER', name: '', occupation: '', organization: '', dateOfBirth: '', idOrPassportNumber: '', phone: '', email: '', address: '' },
];

export function StudentDetailPage({
  studentId,
  onBack,
  onNotify,
}: StudentDetailPageProps) {
  const { apiFetch, idToken, getFreshToken } = useAuth();
  const [student, setStudent] = useState<StudentPortfolioDetail | null>(null);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [majors, setMajors] = useState<MajorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncingDocs, setSyncingDocs] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoCacheBust, setPhotoCacheBust] = useState<number>(0);
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const [notepadCopied, setNotepadCopied] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [syncKeyOpen, setSyncKeyOpen] = useState(false);
  const [generatingSyncKey, setGeneratingSyncKey] = useState(false);
  const [syncKeyData, setSyncKeyData] = useState<{
    key: string;
    endpoint: string;
    directUrl: string;
    expiresAt: string;
  } | null>(null);
  const [copiedKeyField, setCopiedKeyField] = useState<string | null>(null);
  const autoSyncedStudentRef = useRef<number | null>(null);
  const portfolioFormRef = useRef<HTMLFormElement | null>(null);

  const [form, setForm] = useState<PortfolioFormState>({
    fullName: '',
    surname: '',
    givenName: '',
    gender: '',
    religion: '',
    maritalStatus: '',
    dateOfBirth: '',
    placeOfBirth: '',
    nationality: '',
    country: '',
    currentOccupation: '',
    drugHistory: 'NO',
    physicalStatus: 'HEALTHY',
    address: '',
    addressCountry: '',
    addressProvince: '',
    addressCity: '',
    addressZip: '',
    email: '',
    phone: '',
    passportNumber: '',
    passportIssueDate: '',
    passportExpiryDate: '',
    studentInChina: 'no',
  });
  const [educationHistory, setEducationHistory] = useState<EducationHistoryRow[]>(
    DEFAULT_EDUCATION_ROWS
  );
  const [familyMembers, setFamilyMembers] = useState<FamilyMemberRow[]>(
    DEFAULT_FAMILY_ROWS
  );
  const [referee, setReferee] = useState<RefereeProfile>({ ...DEFAULT_REFEREE_PROFILE });
  const [financialSupport, setFinancialSupport] = useState<FinancialSupportProfile>({
    supporterName: '',
    relation: 'FATHER',
    occupation: '',
    workUnit: '',
    phone: '',
    email: '',
    address: '',
  });
  const [documentValidity, setDocumentValidity] = useState<DocumentValidityRecord[]>([]);
  const [englishProficiency, setEnglishProficiency] =
    useState<EnglishProficiencyRecord | null>(null);
  const [cscaScoreReport, setCscaScoreReport] =
    useState<CscaScoreReportRecord | null>(null);
  const [chineseStudyCertificate, setChineseStudyCertificate] =
    useState<ChineseStudyCertificateRecord | null>(null);
  const [chineseVisa, setChineseVisa] =
    useState<ChineseVisaRecord | null>(null);

  // Add application form
  const [showAddApp, setShowAddApp] = useState(false);
  const [newAppUniId, setNewAppUniId] = useState<number | ''>('');
  const [newAppMajorId, setNewAppMajorId] = useState<number | ''>('');
  const [showQuickUniAdd, setShowQuickUniAdd] = useState(false);
  const [quickUniName, setQuickUniName] = useState('');
  const [savingQuickUni, setSavingQuickUni] = useState(false);
  const [showQuickMajorAdd, setShowQuickMajorAdd] = useState(false);
  const [quickMajorName, setQuickMajorName] = useState('');
  const [quickMajorDegree, setQuickMajorDegree] = useState('Bachelor');
  const [savingQuickMajor, setSavingQuickMajor] = useState(false);
  const [newAppPortalMode, setNewAppPortalMode] = useState<'online' | 'offline_only'>('online');
  const [newAppPortalUrl, setNewAppPortalUrl] = useState('');
  const [newAppUser, setNewAppUser] = useState('');
  const [newAppPass, setNewAppPass] = useState('');
  const [showNewAppPass, setShowNewAppPass] = useState(false);
  const [loadingUniCreds, setLoadingUniCreds] = useState(false);
  const [extraAppAccounts, setExtraAppAccounts] = useState<
    UniversityDefaultCredentials['additionalAccounts']
  >([]);
  const [primaryAppCreds, setPrimaryAppCreds] = useState<{
    portalUrl: string;
    username: string;
    password: string;
  } | null>(null);

  // Edit existing application portal / university / major
  const [editingAppId, setEditingAppId] = useState<number | null>(null);
  const [editAppUniId, setEditAppUniId] = useState<number | ''>('');
  const [editAppMajorId, setEditAppMajorId] = useState<number | ''>('');
  const [editAppPortalMode, setEditAppPortalMode] = useState<'online' | 'offline_only'>('online');
  const [editAppPortalUrl, setEditAppPortalUrl] = useState('');
  const [editAppUser, setEditAppUser] = useState('');
  const [editAppPass, setEditAppPass] = useState('');
  const [showEditAppPass, setShowEditAppPass] = useState(false);
  const [savingAppEdit, setSavingAppEdit] = useState(false);

  const [revealedApp, setRevealedApp] = useState<{
    applicationId: number;
    universityName: string;
    majorName: string;
    portalUrl: string;
    portalUsername: string;
    portalPassword: string;
    portalLaunchUrl: string;
    universityNotes?: string;
    extensionActive?: boolean;
    extensionVersion?: string;
  } | null>(null);
  const [applyingOfflineAppId, setApplyingOfflineAppId] = useState<number | null>(null);
  const [crossCheckAppId, setCrossCheckAppId] = useState<number | null | 'default'>(null);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, uRes, mRes] = await Promise.all([
        apiFetch<{ student: StudentPortfolioDetail }>(`/api/students/${studentId}`),
        apiFetch<{ universities: UniversityItem[] }>('/api/universities'),
        apiFetch<{ majors: MajorItem[] }>('/api/majors'),
      ]);
      const st = sRes.student;
      setStudent(st);
      setUniversities(uRes.universities);
      setMajors(mRes.majors);

      const computedFull =
        [st.surname, st.givenName].filter(Boolean).join(' ') || st.fullName || '';

      setForm({
        fullName: st.fullName || computedFull,
        surname: st.surname || '',
        givenName: st.givenName || '',
        gender: st.gender || '',
        religion: st.religion || '',
        maritalStatus: st.maritalStatus || '',
        dateOfBirth: st.dateOfBirth || '',
        placeOfBirth: st.placeOfBirth || '',
        nationality: st.nationality || '',
        country: st.country || '',
        currentOccupation: st.currentOccupation || '',
        drugHistory: st.drugHistory || 'NO',
        physicalStatus: st.physicalStatus || 'HEALTHY',
        address: st.address || '',
        addressCountry: st.addressCountry || '',
        addressProvince: st.addressProvince || '',
        addressCity: st.addressCity || '',
        addressZip: st.addressZip || '',
        email: st.email || '',
        phone: st.phone || '',
        passportNumber: st.passportNumber || '',
        passportIssueDate: st.passportIssueDate || '',
        passportExpiryDate: st.passportExpiryDate || '',
        studentInChina:
          st.studentInChina === 'yes' || st.studentInChina === 'no'
            ? st.studentInChina
            : st.chineseStudyCertificate || st.chineseVisa
            ? 'yes'
            : 'no',
      });

      const inferDetailDiploma = (status: string, school: string) => {
        const st = (status || '').toUpperCase();
        if (!school && !st) return '';
        if (st.includes('PHD') || st.includes('DOCTOR')) return 'DOCTORAL DEGREE';
        if (st.includes('MASTER')) return 'MASTER DEGREE';
        if (st.includes('BACHELOR') || st.includes('HONOUR')) return 'BACHELOR DEGREE';
        if (st.includes('DIPLOMA')) return 'DIPLOMA CERTIFICATE';
        if (st.includes('JUNIOR')) return 'JUNIOR HIGH DIPLOMA';
        return school ? 'HIGH SCHOOL DIPLOMA' : '';
      };
      if (Array.isArray(st.educationHistory) && st.educationHistory.length > 0) {
        const mapped = st.educationHistory.map((row, idx) => ({
          universityName: row.universityName || '',
          studyDuration: row.studyDuration || '',
          major: row.major || '',
          educationStatus:
            row.educationStatus ||
            (idx === st.educationHistory!.length - 1 && idx > 0 ? 'JUNIOR HIGH' : 'SENIOR HIGH'),
          diplomaReceived:
            row.diplomaReceived ||
            inferDetailDiploma(
              row.educationStatus || (idx > 0 ? 'JUNIOR HIGH' : 'SENIOR HIGH'),
              row.universityName || ''
            ),
        }));
        if (mapped.length === 1) {
          mapped.push({
            universityName: '',
            studyDuration: '',
            major: '',
            educationStatus: 'JUNIOR HIGH',
            diplomaReceived: '',
          });
        }
        setEducationHistory(mapped);
      } else {
        const senior = {
          universityName: st.institutionName || '',
          studyDuration: (st.educationDuration || '').toUpperCase(),
          major: st.subjectMajor || '',
          educationStatus: 'SENIOR HIGH',
          diplomaReceived: st.institutionName ? 'HIGH SCHOOL DIPLOMA' : '',
        };
        const junior = {
          universityName: '',
          studyDuration: '',
          major: '',
          educationStatus: 'JUNIOR HIGH',
          diplomaReceived: '',
        };
        setEducationHistory([senior, junior]);
      }

      const father = st.familyMembers?.[0] || {
        relation: 'FATHER',
        name: st.fatherName || '',
        occupation: '',
        organization: '',
        dateOfBirth: st.fatherDob || '',
        idOrPassportNumber: st.fatherIdOrPassport || '',
        phone: st.phone || '',
        email: st.email || '',
        address: st.address || '',
      };
      const mother = st.familyMembers?.[1] || {
        relation: 'MOTHER',
        name: st.motherName || '',
        occupation: '',
        organization: '',
        dateOfBirth: st.motherDob || '',
        idOrPassportNumber: st.motherIdOrPassport || '',
        phone: st.phone || '',
        email: st.email || '',
        address: st.address || '',
      };
      const sharedParentPhone = father.phone || mother.phone || st.phone || '';
      const sharedParentEmail = father.email || mother.email || st.email || '';
      const sharedParentAddress = father.address || mother.address || st.address || '';

      setFamilyMembers([
        {
          relation: father.relation || 'FATHER',
          name: father.name || '',
          occupation: father.occupation || '',
          organization: father.organization || '',
          dateOfBirth: father.dateOfBirth || '',
          idOrPassportNumber: father.idOrPassportNumber || '',
          phone: sharedParentPhone,
          email: sharedParentEmail,
          address: sharedParentAddress,
        },
        {
          relation: mother.relation || 'MOTHER',
          name: mother.name || '',
          occupation: mother.occupation || '',
          organization: mother.organization || '',
          dateOfBirth: mother.dateOfBirth || '',
          idOrPassportNumber: mother.idOrPassportNumber || '',
          phone: sharedParentPhone,
          email: sharedParentEmail,
          address: sharedParentAddress,
        },
      ]);

      setReferee({
        name: st.referee?.name || DEFAULT_REFEREE_PROFILE.name,
        institution: st.referee?.institution || DEFAULT_REFEREE_PROFILE.institution,
        title: st.referee?.title || DEFAULT_REFEREE_PROFILE.title,
        phone: st.referee?.phone || DEFAULT_REFEREE_PROFILE.phone,
        email: st.referee?.email || DEFAULT_REFEREE_PROFILE.email,
        address: st.referee?.address || DEFAULT_REFEREE_PROFILE.address,
      });

      const fin = st.financialSupport;
      const unifiedFromFather = buildUnifiedFatherSponsorProfile(
        {
          ...father,
          name: father.name || fin?.supporterName || st.fatherName || '',
          occupation: father.occupation || fin?.occupation || '',
          organization: father.organization || fin?.workUnit || '',
          phone: sharedParentPhone || fin?.phone || '',
          email: sharedParentEmail || fin?.email || '',
          address: sharedParentAddress || fin?.address || '',
        },
        {
          phone: sharedParentPhone,
          email: sharedParentEmail,
          address: sharedParentAddress,
        }
      );
      setFinancialSupport({
        ...unifiedFromFather,
        relation: 'FATHER',
      });

      const todayIso = getTodayIsoDate();
      setDocumentValidity(
        Array.isArray(st.documentValidity)
          ? st.documentValidity.map((rec) =>
              evaluateDocumentValidity({
                docKind: rec.docKind,
                fileName: rec.fileName || '',
                issueDate: rec.issueDate || null,
                expiryDate: rec.expiryDate || null,
                validityMonths: rec.validityMonths ?? null,
                referenceDateIso: todayIso,
              })
            )
          : []
      );
      setEnglishProficiency(st.englishProficiency || null);
      setCscaScoreReport(st.cscaScoreReport || null);
      setChineseStudyCertificate(st.chineseStudyCertificate || null);
      setChineseVisa(st.chineseVisa || null);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load student portfolio.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch, studentId, onNotify]);

  const handleSyncFromDocuments = useCallback(
    async (silent = false) => {
      setSyncingDocs(true);
      try {
        const res = await apiFetch<{
          ok: boolean;
          updatedFieldsCount: number;
          scannedDocs: string[];
        }>(`/api/students/${studentId}/sync-from-documents`, {
          method: 'POST',
        });
        await loadPortfolio();
        if (!silent || res.updatedFieldsCount > 0) {
          onNotify(
            res.updatedFieldsCount > 0
              ? `Synced ${res.updatedFieldsCount} field(s) from Application Form / CV.`
              : 'Checked Application Form / CV — portfolio is up to date.',
            'success'
          );
        }
      } catch (err) {
        if (!silent) {
          onNotify(
            err instanceof Error ? err.message : 'Unable to sync fields from Application Form / CV.',
            'error'
          );
        }
      } finally {
        setSyncingDocs(false);
      }
    },
    [apiFetch, loadPortfolio, onNotify, studentId]
  );

  useEffect(() => {
    setPhotoLoadError(false);
    void loadPortfolio();
  }, [loadPortfolio]);

  useEffect(() => {
    if (
      student &&
      student.id === studentId &&
      student.needsDocumentSync &&
      autoSyncedStudentRef.current !== studentId &&
      !syncingDocs
    ) {
      autoSyncedStudentRef.current = studentId;
      void handleSyncFromDocuments(true);
    }
  }, [handleSyncFromDocuments, student, studentId, syncingDocs]);

  useEffect(() => {
    if (!revealedApp || (revealedApp.extensionActive && revealedApp.extensionVersion === '1.4.0')) {
      return;
    }
    const recheck = async () => {
      const syncRes = await syncPortalAutofillToExtension({
        portalUrl: revealedApp.portalUrl,
        applicationId: revealedApp.applicationId,
        studentId,
        universityName: revealedApp.universityName,
        majorName: revealedApp.majorName,
        username: revealedApp.portalUsername,
        password: revealedApp.portalPassword,
      });
      if (syncRes.extensionActive) {
        setRevealedApp((prev) =>
          prev
            ? {
                ...prev,
                extensionActive: true,
                extensionVersion: syncRes.extensionVersion,
              }
            : null
        );
        onNotify(
          `Auto-Login Extension (v${syncRes.extensionVersion}) connected! Click "Open Portal" to log in automatically.`,
          'success'
        );
      }
    };
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, [revealedApp, studentId, onNotify]);

  async function handleSaveEdits(e?: React.FormEvent) {
    e?.preventDefault();
    setSaving(true);
    try {
      const currentFather = familyMembers[0] || {
        relation: 'FATHER',
        name: '',
        occupation: '',
        organization: '',
        dateOfBirth: '',
        idOrPassportNumber: '',
        phone: form.phone,
        email: form.email,
        address: form.address,
      };
      const syncedFather: FamilyMemberRow = {
        ...currentFather,
        relation: currentFather.relation || 'FATHER',
        name: currentFather.name || financialSupport.supporterName || '',
        occupation: currentFather.occupation || financialSupport.occupation || '',
        organization: currentFather.organization || financialSupport.workUnit || '',
        phone: currentFather.phone || financialSupport.phone || form.phone || '',
        email: currentFather.email || financialSupport.email || form.email || '',
        address: currentFather.address || financialSupport.address || form.address || '',
      };
      const syncedFamily = familyMembers.map((row, i) =>
        i === 0
          ? syncedFather
          : {
              ...row,
              phone: row.phone || syncedFather.phone,
              email: row.email || syncedFather.email,
              address: row.address || syncedFather.address,
            }
      );
      const unifiedSponsor = buildUnifiedFatherSponsorProfile(syncedFather, {
        phone: syncedFather.phone || form.phone,
        email: syncedFather.email || form.email,
        address: syncedFather.address || form.address,
      });

      const normalizedEng = englishProficiency
        ? normalizeEnglishProficiencyRecord(
            englishProficiency as unknown as Record<string, unknown>,
            englishProficiency.sourceFileName
          )
        : null;
      const normalizedCsca = cscaScoreReport
        ? normalizeCscaScoreReportRecord(
            cscaScoreReport as unknown as Record<string, unknown>,
            cscaScoreReport.sourceFileName
          )
        : null;
      const normalizedChineseStudy = chineseStudyCertificate
        ? normalizeChineseStudyCertificateRecord(
            chineseStudyCertificate as unknown as Record<string, unknown>,
            chineseStudyCertificate.sourceFileName
          )
        : null;
      const normalizedChineseVisa = chineseVisa
        ? normalizeChineseVisaRecord(
            chineseVisa as unknown as Record<string, unknown>,
            chineseVisa.sourceFileName
          )
        : null;

      await apiFetch(`/api/students/${studentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...form,
          educationHistory,
          familyMembers: syncedFamily,
          referee,
          financialSupport: unifiedSponsor,
          documentValidity,
          englishProficiency: normalizedEng,
          cscaScoreReport: normalizedCsca,
          chineseStudyCertificate: normalizedChineseStudy,
          chineseVisa: normalizedChineseVisa,
        }),
      });
      onNotify('Student portfolio updated & logged.', 'success');
      window.dispatchEvent(new CustomEvent('crm-students-updated'));
      await loadPortfolio();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(appId: number, status: ApplicationStatus) {
    try {
      await apiFetch(`/api/applications/${appId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotify(`Application status updated to ${status}`, 'success');
      window.dispatchEvent(new CustomEvent('crm-students-updated'));
      await loadPortfolio();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    }
  }

  async function handleSelectNewUni(uniId: number | '') {
    setNewAppUniId(uniId);
    setExtraAppAccounts([]);
    setPrimaryAppCreds(null);
    if (!uniId) {
      setNewAppPortalUrl('');
      setNewAppUser('');
      setNewAppPass('');
      return;
    }

    setLoadingUniCreds(true);
    try {
      const creds = await apiFetch<UniversityDefaultCredentials>(
        `/api/universities/${uniId}/default-credentials`,
        { method: 'POST' }
      );
      setNewAppPortalUrl(creds.portalUrl || '');
      setNewAppUser(creds.portalUsername || '');
      setNewAppPass(creds.portalPassword || '');
      setPrimaryAppCreds({
        portalUrl: creds.portalUrl || '',
        username: creds.portalUsername || '',
        password: creds.portalPassword || '',
      });
      setExtraAppAccounts(creds.additionalAccounts || []);
      const hasAny = Boolean(
        creds.portalUrl ||
          creds.portalUsername ||
          creds.portalPassword ||
          (creds.additionalAccounts && creds.additionalAccounts.length > 0)
      );
      setNewAppPortalMode(hasAny ? 'online' : 'offline_only');
    } catch {
      const uni = universities.find((u) => u.id === uniId);
      if (uni?.defaultPortalUrl) {
        setNewAppPortalUrl(uni.defaultPortalUrl);
        setNewAppPortalMode('online');
      } else {
        setNewAppPortalMode('offline_only');
      }
    } finally {
      setLoadingUniCreds(false);
    }
  }

  async function handleQuickAddUniInStudent() {
    const clean = quickUniName.trim();
    if (clean.length < 2) {
      onNotify('Enter a university name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickUni(true);
    try {
      const resp = await apiFetch<{ university: UniversityItem }>('/api/universities', {
        method: 'POST',
        body: JSON.stringify({ name: clean, country: 'China' }),
      });
      const created = resp.university;
      setUniversities((prev) => {
        const filtered = prev.filter((u) => u.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setQuickUniName('');
      setShowQuickUniAdd(false);
      await handleSelectNewUni(created.id);
      onNotify(`University "${created.name}" added.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add university.', 'error');
    } finally {
      setSavingQuickUni(false);
    }
  }

  async function handleQuickAddMajorInStudent() {
    const clean = quickMajorName.trim();
    if (clean.length < 2) {
      onNotify('Enter a major name (at least 2 characters).', 'error');
      return;
    }
    setSavingQuickMajor(true);
    try {
      const resp = await apiFetch<{ major: MajorItem }>('/api/majors', {
        method: 'POST',
        body: JSON.stringify({ name: clean, degreeLevel: quickMajorDegree || 'Bachelor' }),
      });
      const created = resp.major;
      setMajors((prev) => {
        const filtered = prev.filter((m) => m.id !== created.id);
        return [...filtered, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setNewAppMajorId(created.id);
      setQuickMajorName('');
      setShowQuickMajorAdd(false);
      onNotify(`Major "${created.name}" added.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add major.', 'error');
    } finally {
      setSavingQuickMajor(false);
    }
  }

  async function handleRevealAndOpen(
    appId: number,
    portalUrl: string,
    isOfflineOnly = false
  ) {
    if (isOfflineOnly) {
      setApplyingOfflineAppId(appId);
      try {
        const { fileName } = await downloadApplicationOfflineForm(appId, getFreshToken);
        onNotify(`Auto-filled & downloaded ${fileName}`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to auto-fill offline form.',
          'error'
        );
      } finally {
        setApplyingOfflineAppId(null);
      }
      return;
    }

    try {
      const [creds, extTokenRes] = await Promise.all([
        apiFetch<{
          universityName: string;
          majorName: string;
          portalUsername: string;
          portalPassword: string;
          portalUrl: string;
          universityNotes?: string;
        }>(`/api/applications/${appId}/reveal-credentials`, { method: 'POST' }),
        apiFetch<{ token: string }>('/api/auth/extension-token', {
          method: 'POST',
        }),
      ]);

      const rawTarget = creds.portalUrl || portalUrl;
      const syncRes = await syncPortalAutofillToExtension({
        portalUrl: rawTarget,
        applicationId: appId,
        studentId,
        universityName: creds.universityName,
        majorName: creds.majorName || '',
        username: creds.portalUsername,
        password: creds.portalPassword,
        profileData: student
          ? {
              passport: {
                passportNumber: student.passportNumber,
                surname: student.surname,
                givenName: student.givenName,
                fullName: student.fullName,
                gender: student.gender,
                religion: student.religion,
                maritalStatus: student.maritalStatus,
                nationality: student.nationality,
                country: student.country,
                currentOccupation: student.currentOccupation,
                placeOfBirth: student.placeOfBirth,
                dateOfBirth: student.dateOfBirth,
                issueDate: student.passportIssueDate,
                expiryDate: student.passportExpiryDate,
                drugHistory: form.drugHistory || student.drugHistory || 'NO',
                physicalStatus: form.physicalStatus || student.physicalStatus || 'HEALTHY',
              },
              contact: {
                phone: student.phone,
                email: student.email,
                address: student.address,
                addressCountry: student.addressCountry,
                addressProvince: form.addressProvince || student.addressProvince || '',
                addressCity: student.addressCity,
                addressZip: student.addressZip,
              },
              parents: {
                father: {
                  name: familyMembers[0]?.name || student.fatherName,
                  occupation: familyMembers[0]?.occupation || '',
                  organization: familyMembers[0]?.organization || '',
                  dateOfBirth: familyMembers[0]?.dateOfBirth || student.fatherDob,
                  idOrPassportNumber:
                    familyMembers[0]?.idOrPassportNumber || student.fatherIdOrPassport,
                  phone: familyMembers[0]?.phone || student.phone,
                  email: familyMembers[0]?.email || student.email,
                  address: familyMembers[0]?.address || student.address,
                },
                mother: {
                  name: familyMembers[1]?.name || student.motherName,
                  occupation: familyMembers[1]?.occupation || '',
                  organization: familyMembers[1]?.organization || '',
                  dateOfBirth: familyMembers[1]?.dateOfBirth || student.motherDob,
                  idOrPassportNumber:
                    familyMembers[1]?.idOrPassportNumber || student.motherIdOrPassport,
                  phone: familyMembers[1]?.phone || familyMembers[0]?.phone || student.phone,
                  email: familyMembers[1]?.email || familyMembers[0]?.email || student.email,
                  address: familyMembers[1]?.address || familyMembers[0]?.address || student.address,
                },
              },
              education: {
                institutionName: educationHistory[0]?.universityName || student.institutionName,
                subjectMajor: educationHistory[0]?.major || student.subjectMajor,
                duration: educationHistory[0]?.studyDuration || student.educationDuration,
                diplomaReceived: educationHistory[0]?.diplomaReceived || '',
                history: educationHistory,
              },
              referee,
              financialSupport,
            }
          : null,
      });

      const portalLaunchUrl = rawTarget
        ? buildPortalAutofillUrl(rawTarget, {
            token: extTokenRes.token,
            applicationId: appId,
            studentId,
            apiOrigin: window.location.origin,
          })
        : '';

      setRevealedApp({
        applicationId: appId,
        universityName: creds.universityName,
        majorName: creds.majorName || '',
        portalUrl: rawTarget,
        portalUsername: creds.portalUsername,
        portalPassword: creds.portalPassword,
        portalLaunchUrl,
        universityNotes: creds.universityNotes,
        extensionActive: syncRes.extensionActive,
        extensionVersion: syncRes.extensionVersion,
      });

      if (!portalLaunchUrl) {
        onNotify(
          `No portal link stored for ${creds.universityName} yet — check Hidden University Vault.`,
          'info'
        );
      } else if (syncRes.extensionActive) {
        onNotify(
          'Opening portal with automatic User ID & Password login...',
          'success'
        );
        const a = document.createElement('a');
        a.href = portalLaunchUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        onNotify(
          'Install/enable the Auto-Fill Extension (.zip) once in Chrome to auto-fill User ID & Password.',
          'info'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reveal credentials.', 'error');
    }
  }

  async function handleAddApplication(e: React.FormEvent) {
    e.preventDefault();
    if (!newAppUniId || !newAppMajorId) {
      onNotify('Select both University and Major.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/students/${studentId}/applications`, {
        method: 'POST',
        body: JSON.stringify({
          universityId: Number(newAppUniId),
          majorId: Number(newAppMajorId),
          portalUrl: newAppPortalMode === 'offline_only' ? '' : newAppPortalUrl.trim(),
          portalUsername: newAppPortalMode === 'offline_only' ? '' : newAppUser.trim(),
          portalPassword: newAppPortalMode === 'offline_only' ? '' : newAppPass,
          status: 'Draft',
        }),
      });
      onNotify('New university application added.', 'success');
      setShowAddApp(false);
      setNewAppUniId('');
      setNewAppMajorId('');
      setNewAppPortalMode('online');
      setNewAppPortalUrl('');
      setNewAppUser('');
      setNewAppPass('');
      await loadPortfolio();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add application.', 'error');
    }
  }

  async function handleStartEditApp(app: StudentPortfolioDetail['applications'][number]) {
    if (editingAppId === app.id) {
      setEditingAppId(null);
      return;
    }
    setEditingAppId(app.id);
    setEditAppUniId(app.universityId);
    setEditAppMajorId(app.majorId);
    setEditAppPortalUrl(app.portalUrl || '');
    setEditAppUser('');
    setEditAppPass('');
    setShowEditAppPass(false);
    setEditAppPortalMode(app.portalUrl || app.hasCredentials ? 'online' : 'offline_only');
    try {
      const creds = await apiFetch<{
        portalUsername: string;
        portalPassword: string;
        portalUrl: string;
      }>(`/api/applications/${app.id}/reveal-credentials`, { method: 'POST' });
      const resolvedUrl = creds.portalUrl || app.portalUrl || '';
      setEditAppPortalUrl(resolvedUrl);
      setEditAppUser(creds.portalUsername || '');
      setEditAppPass(creds.portalPassword || '');
      setEditAppPortalMode(
        resolvedUrl || creds.portalUsername || creds.portalPassword ? 'online' : 'offline_only'
      );
    } catch {
      // keep fallback state
    }
  }

  async function handleSaveEditApp(e: React.FormEvent, appId: number) {
    e.preventDefault();
    setSavingAppEdit(true);
    try {
      await apiFetch(`/api/applications/${appId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          universityId: editAppUniId ? Number(editAppUniId) : undefined,
          majorId: editAppMajorId ? Number(editAppMajorId) : undefined,
          portalUrl: editAppPortalMode === 'offline_only' ? '' : editAppPortalUrl.trim(),
          portalUsername: editAppPortalMode === 'offline_only' ? '' : editAppUser.trim(),
          portalPassword: editAppPortalMode === 'offline_only' ? '' : editAppPass,
        }),
      });
      onNotify(
        editAppPortalMode === 'offline_only'
          ? 'Application updated to Offline Form Only (No Portal).'
          : 'Application university & portal credentials updated!',
        'success'
      );
      setEditingAppId(null);
      await loadPortfolio();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update application.', 'error');
    } finally {
      setSavingAppEdit(false);
    }
  }

  function updatePersonalField<K extends keyof PortfolioFormState>(
    key: K,
    val: string
  ) {
    const prevVal = form[key];
    setForm((prev) => {
      const next = { ...prev, [key]: val };
      if (key === 'surname' || key === 'givenName') {
        next.fullName = [next.surname, next.givenName].filter(Boolean).join(' ');
      }
      return next;
    });

    if (key === 'phone' || key === 'email' || key === 'address') {
      const contactKey: 'phone' | 'email' | 'address' = key;
      setFamilyMembers((prev) =>
        prev.map((row) => {
          const cur = row[contactKey] || '';
          if (!cur || cur === prevVal) {
            return { ...row, [contactKey]: val };
          }
          return row;
        })
      );
      setFinancialSupport((prev) => {
        if ((prev.relation || 'FATHER').toUpperCase() === 'FATHER') {
          const cur = prev[contactKey] || '';
          if (!cur || cur === prevVal) {
            return { ...prev, [contactKey]: val };
          }
        }
        return prev;
      });
    }
  }

  function updateEduRow(
    idx: number,
    key: keyof EducationHistoryRow,
    val: string
  ) {
    setEducationHistory((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: val } : row))
    );
  }

  function updateFamilyRow(
    idx: number,
    key: keyof FamilyMemberRow,
    val: string
  ) {
    if (key === 'phone' || key === 'email' || key === 'address') {
      updateFamilySharedContact(key, val);
      return;
    }
    setFamilyMembers((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: val } : row))
    );
    if (idx === 0) {
      if (key === 'name') {
        setFinancialSupport((prev) => ({ ...prev, relation: 'FATHER', supporterName: val }));
      } else if (key === 'occupation') {
        setFinancialSupport((prev) => ({ ...prev, relation: 'FATHER', occupation: val }));
      } else if (key === 'organization') {
        setFinancialSupport((prev) => ({ ...prev, relation: 'FATHER', workUnit: val }));
      }
    }
  }

  function updateFamilySharedContact(
    key: 'phone' | 'email' | 'address',
    val: string
  ) {
    setFamilyMembers((prev) => prev.map((row) => ({ ...row, [key]: val })));
    setFinancialSupport((prev) => ({ ...prev, relation: 'FATHER', [key]: val }));
  }

  function updateUnifiedSponsorField(
    key: keyof FinancialSupportProfile,
    val: string
  ) {
    if (key === 'phone' || key === 'email' || key === 'address') {
      updateFamilySharedContact(key, val);
      return;
    }
    setFinancialSupport((prev) => ({ ...prev, [key]: val }));
    if (key === 'supporterName') {
      setFamilyMembers((prev) =>
        prev.map((row, i) => (i === 0 ? { ...row, name: val } : row))
      );
    } else if (key === 'occupation') {
      setFamilyMembers((prev) =>
        prev.map((row, i) => (i === 0 ? { ...row, occupation: val } : row))
      );
    } else if (key === 'workUnit') {
      setFamilyMembers((prev) =>
        prev.map((row, i) => (i === 0 ? { ...row, organization: val } : row))
      );
    }
  }

  function syncFinancialFromFather() {
    const father = familyMembers[0];
    if (!father) return;
    setFinancialSupport(
      buildUnifiedFatherSponsorProfile(father, {
        phone: form.phone,
        email: form.email,
        address: form.address,
      })
    );
    onNotify("Sponsor, Financial & Emergency Contact synced from Father's information.", 'success');
  }

  function addComplianceValidityDoc(docKind: ComplianceDocKind) {
    setDocumentValidity((prev) => {
      if (prev.some((d) => d.docKind === docKind)) return prev;
      return [
        ...prev,
        evaluateDocumentValidity({
          docKind,
          fileName: docKind === 'medical' ? 'Medical Report' : 'Non-Criminal Certificate',
          issueDate: null,
          expiryDate: null,
          validityMonths: 6,
          referenceDateIso: getTodayIsoDate(),
        }),
      ];
    });
  }

  function updateValidityRowDate(
    docKind: ComplianceDocKind,
    field: 'issueDate' | 'expiryDate',
    nextIso: string
  ) {
    const todayIso = getTodayIsoDate();
    setDocumentValidity((prev) =>
      prev.map((rec) => {
        if (rec.docKind !== docKind) return rec;
        return evaluateDocumentValidity({
          docKind: rec.docKind,
          fileName: rec.fileName,
          issueDate: (field === 'issueDate' ? nextIso : rec.issueDate) || null,
          expiryDate: (field === 'expiryDate' ? nextIso : rec.expiryDate) || null,
          validityMonths: rec.validityMonths ?? null,
          referenceDateIso: todayIso,
        });
      })
    );
  }

  function removeComplianceValidityDoc(docKind: ComplianceDocKind) {
    setDocumentValidity((prev) => prev.filter((r) => r.docKind !== docKind));
  }

  function createEmptyEnglishProficiency(): EnglishProficiencyRecord {
    return {
      detected: true,
      testType: 'DUOLINGO',
      testName: 'Duolingo English Test',
      overallScore: '',
      testDate: '',
      expiryDate: '',
      certificateNumber: '',
      cefrLevel: '',
      subscores: {
        listening: '',
        reading: '',
        writing: '',
        speaking: '',
        literacy: '',
        comprehension: '',
        conversation: '',
        production: '',
      },
      notes: '',
      sourceFileName: '',
    };
  }

  function updateEnglishField<K extends keyof EnglishProficiencyRecord>(
    key: K,
    value: EnglishProficiencyRecord[K]
  ) {
    setEnglishProficiency((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function updateEnglishSubscore(
    key: keyof EnglishProficiencyRecord['subscores'],
    value: string
  ) {
    setEnglishProficiency((prev) =>
      prev
        ? {
            ...prev,
            subscores: {
              ...prev.subscores,
              [key]: value,
            },
          }
        : prev
    );
  }

  function createEmptyCscaScoreReport(): CscaScoreReportRecord {
    return {
      detected: true,
      certificateNumber: '',
      testDate: '',
      issueDate: '',
      testCenterCode: '',
      testFormat: '',
      verificationCode: '',
      issuingAuthority: '',
      fullName: form.fullName || '',
      gender: form.gender || '',
      dateOfBirth: form.dateOfBirth || '',
      passportNumber: form.passportNumber || '',
      nationality: form.nationality || '',
      subjects: [{ subject: '', language: '', score: '' }],
      notes: '',
      sourceFileName: '',
    };
  }

  function updateCscaField<K extends keyof CscaScoreReportRecord>(
    key: K,
    value: CscaScoreReportRecord[K]
  ) {
    setCscaScoreReport((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function updateCscaSubjectRow(
    idx: number,
    key: 'subject' | 'language' | 'score',
    value: string
  ) {
    setCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: prev.subjects.map((row, i) =>
              i === idx ? { ...row, [key]: value } : row
            ),
          }
        : prev
    );
  }

  function addCscaSubjectRow() {
    setCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: [...prev.subjects, { subject: '', language: '', score: '' }],
          }
        : prev
    );
  }

  function removeCscaSubjectRow(idx: number) {
    setCscaScoreReport((prev) =>
      prev
        ? {
            ...prev,
            subjects: prev.subjects.filter((_, i) => i !== idx),
          }
        : prev
    );
  }

  function createEmptyChineseStudyCertificate(): ChineseStudyCertificateRecord {
    return {
      detected: true,
      universityName: '',
      major: '',
      studyDuration: '',
      degreeLevel: '',
      enrollmentDate: '',
      expectedGraduationDate: '',
      studentId: '',
      certificateNumber: '',
      issueDate: '',
      notes: '',
      sourceFileName: '',
    };
  }

  function updateChineseStudyField<K extends keyof ChineseStudyCertificateRecord>(
    key: K,
    value: ChineseStudyCertificateRecord[K]
  ) {
    setChineseStudyCertificate((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function createEmptyChineseVisa(): ChineseVisaRecord {
    return {
      detected: true,
      visaType: '',
      visaNumber: '',
      issueDate: '',
      expiryDate: '',
      entries: '',
      durationOfStay: '',
      issuingAuthority: '',
      issuingPlace: '',
      passportNumber: form.passportNumber || '',
      notes: '',
      sourceFileName: '',
    };
  }

  function updateChineseVisaField<K extends keyof ChineseVisaRecord>(
    key: K,
    value: ChineseVisaRecord[K]
  ) {
    setChineseVisa((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function handleUploadStudentPhoto(file: File | null) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('Please select a JPG, PNG, or WEBP photo.', 'error');
      return;
    }
    setUploadingPhoto(true);
    try {
      const optimized = await optimizeDocumentFile(file);
      const fd = new FormData();
      fd.append('photo', optimized, optimized.name);
      const res = await apiFetch<{ ok: boolean; photoStorageKey: string; photoUrl: string }>(
        `/api/students/${studentId}/photo`,
        {
          method: 'POST',
          body: fd,
        }
      );
      setStudent((prev) =>
        prev
          ? { ...prev, photoStorageKey: res.photoStorageKey, photoUrl: res.photoUrl }
          : prev
      );
      setPhotoLoadError(false);
      setPhotoCacheBust(Date.now());
      onNotify('Student profile photo saved! Offline forms will embed it automatically.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to upload photo.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleRemoveStudentPhoto() {
    setUploadingPhoto(true);
    try {
      await apiFetch(`/api/students/${studentId}/photo`, { method: 'DELETE' });
      setStudent((prev) => (prev ? { ...prev, photoStorageKey: '', photoUrl: '' } : prev));
      setPhotoCacheBust(Date.now());
      onNotify('Student profile photo removed.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove photo.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function copyTextSafe(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function buildNotepadPortfolioText(): string {
    const sections: string[] = [];
    const pushSection = (title: string, pairs: Array<[string, string | undefined | null]>) => {
      const lines = pairs
        .map(([k, v]) => [k, (v ?? '').trim()] as const)
        .filter(([, v]) => v.length > 0)
        .map(([k, v]) => `${k} : ${v}`);
      if (lines.length > 0) {
        sections.push(`=== ${title} ===\n${lines.join('\n')}`);
      }
    };

    pushSection('PERSONAL INFORMATION', [
      ['Full Name', form.fullName],
      ['Surname', form.surname],
      ['Given Name', form.givenName],
      ['Gender', form.gender],
      ['Religion', form.religion],
      ['Marital Status', form.maritalStatus],
      ['Date of Birth', form.dateOfBirth],
      ['Place of Birth', form.placeOfBirth],
      ['Nationality', form.nationality],
      ['Country', form.country],
      ['Current Occupation', form.currentOccupation],
      ['Email', form.email],
      ['Phone Number', form.phone],
      ['History of Drug Taking', form.drugHistory],
      ['Physical Status', form.physicalStatus],
      ['Student in China', form.studentInChina === 'yes' ? 'YES' : 'NO'],
      ['Permanent Address Country', form.addressCountry],
      ['Permanent Address Province / State', form.addressProvince],
      ['Permanent Address City', form.addressCity],
      ['Permanent Address Postal / Zip Code', form.addressZip],
      ['Full Street / Residential Address', form.address],
    ]);

    pushSection('PASSPORT INFORMATION', [
      ['Passport Number', form.passportNumber],
      ['Passport Issue Date', form.passportIssueDate],
      ['Passport Expiry Date', form.passportExpiryDate],
    ]);

    if (form.studentInChina === 'yes' || chineseStudyCertificate?.detected) {
      pushSection('CHINESE STUDY CERTIFICATE', [
        ['Chinese University Name', chineseStudyCertificate?.universityName],
        ['Major / Program', chineseStudyCertificate?.major],
        ['Study Duration', chineseStudyCertificate?.studyDuration],
        ['Degree Level', chineseStudyCertificate?.degreeLevel],
        ['Student ID', chineseStudyCertificate?.studentId],
        ['Enrollment Date', chineseStudyCertificate?.enrollmentDate],
        ['Expected Graduation Date', chineseStudyCertificate?.expectedGraduationDate],
        ['Certificate No.', chineseStudyCertificate?.certificateNumber],
        ['Certificate Issue Date', chineseStudyCertificate?.issueDate],
        ['Study Notes', chineseStudyCertificate?.notes],
      ]);
    }

    if (form.studentInChina === 'yes' || chineseVisa?.detected) {
      pushSection('CHINA VISA INFORMATION', [
        ['Visa Type', chineseVisa?.visaType],
        ['Visa Number', chineseVisa?.visaNumber],
        ['Visa Issue Date', chineseVisa?.issueDate],
        ['Visa Expiry Date', chineseVisa?.expiryDate],
        ['Entries', chineseVisa?.entries],
        ['Duration of Stay', chineseVisa?.durationOfStay],
        ['Issuing Authority', chineseVisa?.issuingAuthority],
        ['Issuing Place', chineseVisa?.issuingPlace],
        ['Visa Notes', chineseVisa?.notes],
      ]);
    }

    const eduPairs: Array<[string, string]> = [];
    educationHistory.forEach((row, idx) => {
      const n = idx + 1;
      if (row.educationStatus?.trim()) eduPairs.push([`Education ${n} Level`, row.educationStatus]);
      if (row.universityName?.trim()) eduPairs.push([`Education ${n} School / University`, row.universityName]);
      if (row.major?.trim()) eduPairs.push([`Education ${n} Subject / Major`, row.major]);
      if (row.studyDuration?.trim()) eduPairs.push([`Education ${n} Duration`, row.studyDuration]);
      if (row.diplomaReceived?.trim()) eduPairs.push([`Education ${n} Diploma`, row.diplomaReceived]);
    });
    pushSection('EDUCATION BACKGROUND', eduPairs);

    if (englishProficiency?.detected || englishProficiency?.overallScore || englishProficiency?.testType) {
      pushSection('ENGLISH LANGUAGE PROFICIENCY', [
        ['English Test Type', englishProficiency?.testType],
        ['Overall Score', englishProficiency?.overallScore],
        ['Test Date', englishProficiency?.testDate],
        ['Certificate No.', englishProficiency?.certificateNumber],
        ['Listening', englishProficiency?.subscores?.listening],
        ['Reading', englishProficiency?.subscores?.reading],
        ['Writing', englishProficiency?.subscores?.writing],
        ['Speaking', englishProficiency?.subscores?.speaking],
      ]);
    }

    if (cscaScoreReport?.detected || cscaScoreReport?.certificateNumber) {
      const cscaPairs: Array<[string, string | undefined]> = [
        ['CSCA Certificate No.', cscaScoreReport?.certificateNumber],
        ['Test Date', cscaScoreReport?.testDate],
        ['Issue Date', cscaScoreReport?.issueDate],
        ['Verification Code', cscaScoreReport?.verificationCode],
      ];
      cscaScoreReport?.subjects?.forEach((sub, idx) => {
        if (sub.subject || sub.score) {
          cscaPairs.push([
            `CSCA Subject ${idx + 1}`,
            `${sub.subject || 'Subject'}${sub.language ? ` (${sub.language})` : ''} : ${sub.score || '—'}`,
          ]);
        }
      });
      pushSection('CSCA SCORE REPORT', cscaPairs);
    }

    const familyPairs: Array<[string, string]> = [];
    familyMembers.forEach((fm) => {
      const tag = (fm.relation || 'Family').trim();
      if (fm.name?.trim()) familyPairs.push([`${tag} Name`, fm.name]);
      if (fm.dateOfBirth?.trim()) familyPairs.push([`${tag} Date of Birth`, fm.dateOfBirth]);
      if (fm.idOrPassportNumber?.trim()) familyPairs.push([`${tag} NID / Passport No.`, fm.idOrPassportNumber]);
      if (fm.occupation?.trim()) familyPairs.push([`${tag} Occupation`, fm.occupation]);
      if (fm.organization?.trim()) familyPairs.push([`${tag} Organization`, fm.organization]);
      if (fm.phone?.trim()) familyPairs.push([`${tag} Phone`, fm.phone]);
      if (fm.email?.trim()) familyPairs.push([`${tag} Email`, fm.email]);
      if (fm.address?.trim()) familyPairs.push([`${tag} Address`, fm.address]);
    });
    pushSection('FAMILY INFORMATION', familyPairs);

    pushSection('FINANCIAL SUPPORT', [
      ['Sponsor Name', financialSupport.supporterName],
      ['Relation', financialSupport.relation],
      ['Occupation', financialSupport.occupation],
      ['Work Unit / Organization', financialSupport.workUnit],
      ['Sponsor Phone', financialSupport.phone],
      ['Sponsor Email', financialSupport.email],
      ['Sponsor Address', financialSupport.address],
    ]);

    pushSection('REFEREE / EMERGENCY CONTACT', [
      ['Referee Name', referee.name],
      ['Institution', referee.institution],
      ['Title', referee.title],
      ['Referee Phone', referee.phone],
      ['Referee Email', referee.email],
      ['Referee Address', referee.address],
    ]);

    if (student?.applications?.length) {
      const appPairs: Array<[string, string]> = [];
      student.applications.forEach((app, idx) => {
        const n = idx + 1;
        appPairs.push([`Application ${n} University`, app.universityName]);
        if (app.majorName) appPairs.push([`Application ${n} Major`, app.majorName]);
        appPairs.push([`Application ${n} Status`, app.status]);
        if (app.portalUrl) appPairs.push([`Application ${n} Portal URL`, app.portalUrl]);
      });
      pushSection('UNIVERSITY APPLICATIONS', appPairs);
    }

    return sections.join('\n\n');
  }

  async function handleCopyPortfolioNotepad() {
    const text = buildNotepadPortfolioText();
    const ok = await copyTextSafe(text);
    if (!ok) {
      onNotify('Clipboard access blocked. Please allow clipboard permission.', 'error');
      return;
    }
    setNotepadCopied(true);
    setTimeout(() => setNotepadCopied(false), 2000);
    onNotify('Portfolio copied in Title : Value Notepad format!', 'success');
  }

  async function handleDownloadPortfolioPdf() {
    const formEl = portfolioFormRef.current;
    if (!formEl || exportingPdf) return;

    setExportingPdf(true);
    const restorers: Array<() => void> = [];

    try {
      // Sync live React DOM values into HTML attributes so svg foreignObject clone captures exact values
      formEl.querySelectorAll('input').forEach((inp) => {
        if (inp.type === 'checkbox' || inp.type === 'radio') {
          const hadAttr = inp.hasAttribute('checked');
          if (inp.checked) inp.setAttribute('checked', 'checked');
          else inp.removeAttribute('checked');
          restorers.push(() => {
            if (hadAttr) inp.setAttribute('checked', 'checked');
            else inp.removeAttribute('checked');
          });
        } else {
          const prevAttr = inp.getAttribute('value');
          inp.setAttribute('value', inp.value);
          restorers.push(() => {
            if (prevAttr === null) inp.removeAttribute('value');
            else inp.setAttribute('value', prevAttr);
          });
        }
      });

      formEl.querySelectorAll('textarea').forEach((ta) => {
        const prevText = ta.textContent ?? '';
        ta.textContent = ta.value;
        restorers.push(() => {
          ta.textContent = prevText;
        });
      });

      formEl.querySelectorAll('select').forEach((sel) => {
        const prevStates = Array.from(sel.options).map((opt) => ({
          opt,
          had: opt.hasAttribute('selected'),
        }));
        Array.from(sel.options).forEach((opt) => {
          if (opt.selected) opt.setAttribute('selected', 'selected');
          else opt.removeAttribute('selected');
        });
        restorers.push(() => {
          prevStates.forEach(({ opt, had }) => {
            if (had) opt.setAttribute('selected', 'selected');
            else opt.removeAttribute('selected');
          });
        });
      });

      const sectionEls = Array.from(formEl.children).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el.tagName === 'SECTION'
      );

      if (sectionEls.length === 0) {
        onNotify('No portfolio sections found to export.', 'error');
        return;
      }

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 8;
      const maxContentW = pageW - margin * 2;
      const maxContentH = pageH - margin * 2;

      const paintPageBackdrop = () => {
        pdf.setFillColor(255, 142, 180);
        pdf.rect(0, 0, pageW, pageH, 'F');
      };

      paintPageBackdrop();
      let cursorY = margin;

      for (const sec of sectionEls) {
        const rect = sec.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        const captureW = Math.ceil(rect.width) + 4;
        const captureH = Math.ceil(rect.height) + 4;
        const captureOpts = {
          pixelRatio: 2,
          width: captureW,
          height: captureH,
          cacheBust: true,
          filter: (node: HTMLElement | Node) => {
            if (node instanceof HTMLElement && node.dataset.pdfIgnore === 'true') {
              return false;
            }
            return true;
          },
        };

        let dataUrl: string;
        try {
          dataUrl = await toPng(sec, captureOpts);
        } catch {
          dataUrl = await toPng(sec, { ...captureOpts, skipFonts: true });
        }

        let drawW = maxContentW;
        let drawH = (captureH / captureW) * drawW;
        if (drawH > maxContentH) {
          const shrink = maxContentH / drawH;
          drawH = maxContentH;
          drawW = drawW * shrink;
        }

        if (cursorY > margin && cursorY + drawH > pageH - margin) {
          pdf.addPage();
          paintPageBackdrop();
          cursorY = margin;
        }

        const drawX = margin + (maxContentW - drawW) / 2;
        pdf.addImage(dataUrl, 'PNG', drawX, cursorY, drawW, drawH, undefined, 'FAST');
        cursorY += drawH + 4;
      }

      const safeBase = (
        form.fullName.trim() ||
        [form.surname, form.givenName].filter(Boolean).join('_') ||
        `Student_${studentId}`
      )
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '');
      pdf.save(`${safeBase || `Student_${studentId}`}_Portfolio.pdf`);
      onNotify('Portfolio PDF downloaded!', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate Portfolio PDF.',
        'error'
      );
    } finally {
      restorers.forEach((fn) => fn());
      setExportingPdf(false);
    }
  }

  async function handleGenerateSyncKey(openModal = true) {
    if (openModal) setSyncKeyOpen(true);
    setGeneratingSyncKey(true);
    try {
      const res = await apiFetch<{
        key: string;
        endpoint: string;
        directUrl: string;
        expiresAt: string;
      }>(`/api/students/${studentId}/portfolio-key`, {
        method: 'POST',
      });
      setSyncKeyData({
        key: res.key,
        endpoint: res.endpoint,
        directUrl: res.directUrl,
        expiresAt: res.expiresAt,
      });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate Portfolio Sync Key.',
        'error'
      );
    } finally {
      setGeneratingSyncKey(false);
    }
  }

  if (loading || !student) {
    return (
      <div className="h-96 animate-pulse rounded-3xl neu-card" />
    );
  }

  const resolvedPhotoSrc = student.photoUrl
    ? `${student.photoUrl}${idToken ? `&token=${encodeURIComponent(idToken)}` : ''}${
        photoCacheBust ? `&v=${photoCacheBust}` : ''
      }`
    : '';
  const hasVisiblePhoto = Boolean(resolvedPhotoSrc && !photoLoadError);

  const displayName =
    form.fullName.trim() ||
    [form.surname, form.givenName].filter(Boolean).join(' ') ||
    student.fullName;

  const isMissingVal = (val?: string | null) => !String(val || '').trim();
  const missingBoxCls =
    'border-2 border-red-400/90 bg-red-50/75 placeholder:text-red-500/75 dark:border-red-500/80 dark:bg-red-950/35';
  const fieldCls = (val?: string | null, extra = '') =>
    `font-mono-tabular mt-1 w-full rounded-xl ${
      isMissingVal(val) ? missingBoxCls : 'neu-inset'
    } px-3 py-1.5 text-sm text-[#1E293B] dark:text-white${extra ? ` ${extra}` : ''}`;
  const tableInputCls = (val?: string | null, extra = '') =>
    `font-mono-tabular w-full rounded-lg ${
      isMissingVal(val) ? missingBoxCls : 'neu-inset'
    } px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white${extra ? ` ${extra}` : ''}`;
  const labelCls =
    'block text-[11px] font-semibold uppercase tracking-wider text-[#334155] dark:text-[#E3AFC6]';

  const missingBoxCount = [
    form.fullName,
    form.surname,
    form.givenName,
    form.gender,
    form.religion,
    form.maritalStatus,
    form.dateOfBirth,
    form.placeOfBirth,
    form.nationality,
    form.country,
    form.currentOccupation,
    form.email,
    form.phone,
    form.drugHistory,
    form.physicalStatus,
    form.studentInChina,
    form.addressCountry,
    form.addressProvince,
    form.addressCity,
    form.addressZip,
    form.address,
    form.passportNumber,
    form.passportIssueDate,
    form.passportExpiryDate,
    ...educationHistory.flatMap((r) => [
      r.universityName,
      r.studyDuration,
      r.educationStatus,
      r.diplomaReceived,
    ]),
    ...familyMembers.flatMap((m) => [
      m.relation,
      m.name,
      m.occupation,
      m.organization,
      m.dateOfBirth,
      m.idOrPassportNumber,
    ]),
    familyMembers[0]?.phone,
    familyMembers[0]?.email,
    familyMembers[0]?.address,
    financialSupport.supporterName,
    financialSupport.relation,
    financialSupport.occupation,
    financialSupport.workUnit,
    financialSupport.phone,
    financialSupport.email,
    financialSupport.address,
    referee.name,
    referee.institution,
    referee.title,
    referee.phone,
    referee.email,
    referee.address,
  ].filter(isMissingVal).length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Clean Header: Back, Profile Pic & Student Name */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <div className="relative h-14 w-12 shrink-0 overflow-hidden rounded-xl neu-card">
            {hasVisiblePhoto ? (
              <img
                src={resolvedPhotoSrc}
                alt={displayName}
                onError={() => setPhotoLoadError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[#334155] dark:text-[#E3AFC6]">
                <Camera className="h-5 w-5" />
              </div>
            )}
          </div>
          <h1 className="font-serif-display text-2xl font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            {displayName}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCrossCheckAppId('default')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#E9AA35] px-3.5 py-2 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95 dark:border-white/15"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            <span>Cross-Check</span>
          </button>
          <button
            type="button"
            disabled={syncingDocs || saving}
            onClick={() => void handleSyncFromDocuments(false)}
            className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] disabled:opacity-60 dark:text-[#FFF0F6]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingDocs ? 'animate-spin' : ''}`} />
            {syncingDocs ? 'Syncing Form / CV...' : 'Sync from Form / CV'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveEdits()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.48)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Medical / Non-Criminal < 3 Months Alert Banner */}
      {documentValidity.some((d) => d.needsUpdate) && (
        <div className="rounded-2xl border border-red-300 bg-red-50/80 px-5 py-3.5 text-xs text-red-950 dark:border-red-500/45 dark:bg-red-950/30 dark:text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-bold text-red-800 dark:text-red-200">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              Document Date Update Required (&lt; 3 Months Remaining or Missing Date)
            </p>
            <span className="font-mono-tabular text-[11px] font-semibold">
              Checked: {getTodayIsoDate()}
            </span>
          </div>
          <ul className="mt-1.5 space-y-1 text-xs">
            {documentValidity
              .filter((d) => d.needsUpdate)
              .map((d) => (
                <li key={d.docKind} className="font-medium">
                  • {d.summaryText}
                </li>
              ))}
          </ul>
        </div>
      )}

      {missingBoxCount > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-50/85 px-4 py-2.5 text-xs font-semibold text-red-900 dark:border-red-500/45 dark:bg-red-950/35 dark:text-red-100">
          {missingBoxCount} Missing Portfolio Field{missingBoxCount === 1 ? '' : 's'} Highlighted in Red — Fill the red boxes &amp; click Save Changes.
        </div>
      )}

      {/* Main Structured Portfolio Form */}
      <form ref={portfolioFormRef} onSubmit={handleSaveEdits} className="space-y-6">
        {/* 1. Personal Information */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
              Personal Information
            </h2>

            <div data-pdf-ignore="true" className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyPortfolioNotepad()}
                title="Copy full portfolio in Title : Value format for Notepad"
                className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
              >
                {notepadCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{notepadCopied ? 'Copied!' : 'Copy Notepad'}</span>
              </button>

              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleDownloadPortfolioPdf()}
                title="Download exact visual replica of this portfolio as PDF"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#EFE94E] px-3 py-1.5 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95 disabled:opacity-60 dark:border-white/15"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5" />
                )}
                <span>{exportingPdf ? 'Exporting PDF...' : 'Download PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleGenerateSyncKey(true)}
                title="Get Portfolio Sync Key for external browser extensions"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                <Key className="h-3.5 w-3.5" />
                <span>Sync Key</span>
              </button>
            </div>
          </div>

          {/* Student Profile Photo Bar (Auto-filled from Scanned Photo / Editable for Offline Forms) */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl neu-inset p-3.5">
            <div className="flex items-center gap-3.5">
              <div className="relative h-24 w-20 shrink-0 overflow-hidden rounded-xl neu-card">
                {hasVisiblePhoto ? (
                  <img
                    src={resolvedPhotoSrc}
                    alt={`${displayName} portrait`}
                    onError={() => setPhotoLoadError(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-center text-[10px] text-[#334155] dark:text-[#E3AFC6]">
                    <Camera className="h-5 w-5 text-[#1E293B] dark:text-[#E3AFC6]" />
                    <span>{photoLoadError ? 'Re-upload' : 'No Photo'}</span>
                  </div>
                )}
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#EFE94E]">
                  Student Profile Photo
                </p>
                <p className="mt-0.5 text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  Auto-selected from scanned photo (e.g., 8.PIC.jpg) or upload manually. Embedded automatically in Offline Forms.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.4)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]">
                {uploadingPhoto ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                <span>{resolvedPhotoSrc ? 'Change Photo' : 'Add Photo'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingPhoto}
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    e.currentTarget.value = '';
                    void handleUploadStudentPhoto(picked);
                  }}
                  className="hidden"
                />
              </label>
              {resolvedPhotoSrc && (
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => void handleRemoveStudentPhoto()}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={labelCls}>Full Name (Surname + Given Name)</label>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) => updatePersonalField('fullName', e.target.value)}
                className={fieldCls(form.fullName)}
              />
            </div>
            <div>
              <label className={labelCls}>Surname</label>
              <input
                type="text"
                value={form.surname}
                onChange={(e) => updatePersonalField('surname', e.target.value)}
                className={fieldCls(form.surname)}
              />
            </div>
            <div>
              <label className={labelCls}>Given Name</label>
              <input
                type="text"
                value={form.givenName}
                onChange={(e) => updatePersonalField('givenName', e.target.value)}
                className={fieldCls(form.givenName)}
              />
            </div>
            <div>
              <label className={labelCls}>Gender</label>
              <input
                type="text"
                value={form.gender}
                onChange={(e) => updatePersonalField('gender', e.target.value)}
                placeholder="MALE / FEMALE"
                className={fieldCls(form.gender)}
              />
            </div>
            <div>
              <label className={labelCls}>Religion</label>
              <input
                type="text"
                value={form.religion}
                onChange={(e) => updatePersonalField('religion', e.target.value)}
                className={fieldCls(form.religion)}
              />
            </div>
            <div>
              <label className={labelCls}>Marital Status</label>
              <input
                type="text"
                value={form.maritalStatus}
                onChange={(e) => updatePersonalField('maritalStatus', e.target.value)}
                placeholder="SINGLE / MARRIED"
                className={fieldCls(form.maritalStatus)}
              />
            </div>
            <div>
              <label className={labelCls}>Date of Birth</label>
              <div className="mt-1">
                <SplitDateBoxes
                  highlightMissing
                  value={form.dateOfBirth}
                  ariaLabelPrefix="Student Date of Birth"
                  onChange={(nextIso) => updatePersonalField('dateOfBirth', nextIso)}
                />
              </div>
            </div>
            <div>
              <label className={labelCls}>Place of Birth</label>
              <input
                type="text"
                value={form.placeOfBirth}
                onChange={(e) => updatePersonalField('placeOfBirth', e.target.value)}
                className={fieldCls(form.placeOfBirth)}
              />
            </div>
            <div>
              <label className={labelCls}>Nationality</label>
              <input
                type="text"
                value={form.nationality}
                onChange={(e) => updatePersonalField('nationality', e.target.value)}
                className={fieldCls(form.nationality)}
              />
            </div>
            <div>
              <label className={labelCls}>Country</label>
              <input
                type="text"
                value={form.country}
                onChange={(e) => updatePersonalField('country', e.target.value)}
                className={fieldCls(form.country)}
              />
            </div>
            <div>
              <label className={labelCls}>Current Occupation</label>
              <input
                type="text"
                value={form.currentOccupation}
                onChange={(e) => updatePersonalField('currentOccupation', e.target.value)}
                placeholder="STUDENT"
                className={fieldCls(form.currentOccupation)}
              />
            </div>
            <div>
              <label className={labelCls}>Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => updatePersonalField('email', e.target.value)}
                className={fieldCls(form.email)}
              />
            </div>
            <div>
              <label className={labelCls}>Phone</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => updatePersonalField('phone', e.target.value)}
                className={fieldCls(form.phone)}
              />
            </div>
            <div>
              <label className={labelCls}>History of Drug Taking</label>
              <input
                type="text"
                value={form.drugHistory}
                onChange={(e) => updatePersonalField('drugHistory', e.target.value)}
                placeholder="NO"
                className={fieldCls(form.drugHistory)}
              />
            </div>
            <div>
              <label className={labelCls}>Physical Status</label>
              <input
                type="text"
                value={form.physicalStatus}
                onChange={(e) => updatePersonalField('physicalStatus', e.target.value)}
                placeholder="HEALTHY"
                className={fieldCls(form.physicalStatus)}
              />
            </div>
            <div>
              <label className={labelCls}>Student in China</label>
              <div
                className={`mt-1 flex h-[34px] items-center gap-4 rounded-xl px-3 ${
                  isMissingVal(form.studentInChina) ? missingBoxCls : 'neu-inset'
                }`}
              >
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#1E293B] dark:text-white">
                  <input
                    type="checkbox"
                    checked={form.studentInChina === 'yes'}
                    onChange={() =>
                      updatePersonalField(
                        'studentInChina',
                        form.studentInChina === 'yes' ? '' : 'yes'
                      )
                    }
                    className="h-4 w-4 rounded accent-[#2563EB]"
                  />
                  <span>Yes</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#1E293B] dark:text-white">
                  <input
                    type="checkbox"
                    checked={form.studentInChina === 'no'}
                    onChange={() =>
                      updatePersonalField(
                        'studentInChina',
                        form.studentInChina === 'no' ? '' : 'no'
                      )
                    }
                    className="h-4 w-4 rounded accent-[#2563EB]"
                  />
                  <span>No</span>
                </label>
              </div>
            </div>

            {/* Detailed / Permanent & JW202 Mailing Address Block */}
            <div className="sm:col-span-2 lg:col-span-3 rounded-xl neu-inset p-3.5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#EFE94E]">
                Permanent &amp; JW202 / Admission Letter Address
              </p>
              <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls}>Country Name</label>
                  <input
                    type="text"
                    value={form.addressCountry}
                    onChange={(e) => updatePersonalField('addressCountry', e.target.value)}
                    className={fieldCls(form.addressCountry)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Province / State</label>
                  <input
                    type="text"
                    value={form.addressProvince}
                    onChange={(e) => updatePersonalField('addressProvince', e.target.value)}
                    placeholder="PROVINCE / STATE"
                    className={fieldCls(form.addressProvince)}
                  />
                </div>
                <div>
                  <label className={labelCls}>City Name</label>
                  <input
                    type="text"
                    value={form.addressCity}
                    onChange={(e) => updatePersonalField('addressCity', e.target.value)}
                    className={fieldCls(form.addressCity)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Postal / Zip Code</label>
                  <input
                    type="text"
                    value={form.addressZip}
                    onChange={(e) => updatePersonalField('addressZip', e.target.value)}
                    className={fieldCls(form.addressZip)}
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className={labelCls}>Full Street / Residential Address</label>
                  <input
                    type="text"
                    value={form.address}
                    onChange={(e) => updatePersonalField('address', e.target.value)}
                    className={fieldCls(form.address)}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Passport Information */}
        <section className="neu-card rounded-2xl p-5">
          <h2 className="font-serif-display border-b border-[#CBD5E1]/70 pb-2.5 text-lg font-bold text-[#1E293B] dark:border-white/10 dark:text-[#FFF0F6]">
            Passport Information
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={labelCls}>Passport Number</label>
              <input
                type="text"
                value={form.passportNumber}
                onChange={(e) => updatePersonalField('passportNumber', e.target.value)}
                className={fieldCls(form.passportNumber)}
              />
            </div>
            <div>
              <label className={labelCls}>Issue Date</label>
              <div className="mt-1">
                <SplitDateBoxes
                  highlightMissing
                  value={form.passportIssueDate}
                  ariaLabelPrefix="Passport Issue Date"
                  onChange={(nextIso) => updatePersonalField('passportIssueDate', nextIso)}
                />
              </div>
            </div>
            <div>
              <label className={labelCls}>Expiry Date</label>
              <div className="mt-1">
                <SplitDateBoxes
                  highlightMissing
                  value={form.passportExpiryDate}
                  ariaLabelPrefix="Passport Expiry Date"
                  onChange={(nextIso) => updatePersonalField('passportExpiryDate', nextIso)}
                />
              </div>
            </div>
          </div>
        </section>

        {/* 3. Education History Table */}
        <section className="neu-card rounded-2xl p-5">
          <h2 className="font-serif-display border-b border-[#CBD5E1]/70 pb-2.5 text-lg font-bold text-[#1E293B] dark:border-white/10 dark:text-[#FFF0F6]">
            Education History
          </h2>
          <div className="mt-4 overflow-x-auto rounded-xl neu-inset">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-[#E2E8F0]/75 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:bg-[#190C14] dark:text-[#EFE94E]">
                <tr>
                  <th className="px-3 py-2.5">Institution / University Name</th>
                  <th className="px-3 py-2.5">Study Duration</th>
                  <th className="px-3 py-2.5">Major</th>
                  <th className="px-3 py-2.5">Education Status</th>
                  <th className="px-3 py-2.5">Diploma Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]/60 dark:divide-white/10">
                {educationHistory.map((row, idx) => (
                  <tr key={idx} className="bg-transparent">
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.universityName}
                        onChange={(e) => updateEduRow(idx, 'universityName', e.target.value)}
                        placeholder={idx === 0 ? 'ABC UNIVERSITY' : 'JUNIOR HIGH SCHOOL'}
                        className={tableInputCls(row.universityName, 'uppercase')}
                      />
                    </td>
                    <td className="p-2">
                      <SplitDurationBoxes
                        highlightMissing
                        value={row.studyDuration}
                        ariaLabelPrefix={`${row.educationStatus || 'Education'} Study Duration`}
                        onChange={(nextDur) => updateEduRow(idx, 'studyDuration', nextDur)}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.major}
                        onChange={(e) => updateEduRow(idx, 'major', e.target.value)}
                        placeholder="Optional — blank if none"
                        className="font-mono-tabular w-full rounded-lg neu-inset px-2.5 py-1.5 text-xs uppercase text-[#1E293B] dark:text-white"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.educationStatus}
                        onChange={(e) => updateEduRow(idx, 'educationStatus', e.target.value)}
                        placeholder={idx === 0 ? 'SENIOR HIGH' : 'JUNIOR HIGH'}
                        className={tableInputCls(row.educationStatus, 'font-semibold uppercase')}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={row.diplomaReceived || ''}
                        onChange={(e) => updateEduRow(idx, 'diplomaReceived', e.target.value)}
                        placeholder={idx === 0 ? 'HIGH SCHOOL DIPLOMA' : 'JUNIOR HIGH DIPLOMA'}
                        className={tableInputCls(row.diplomaReceived, 'uppercase')}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 4. Family Information Table */}
        <section className="neu-card rounded-2xl p-5">
          <h2 className="font-serif-display border-b border-[#CBD5E1]/70 pb-2.5 text-lg font-bold text-[#1E293B] dark:border-white/10 dark:text-[#FFF0F6]">
            Family Information
          </h2>
          <div className="mt-4 overflow-x-auto rounded-xl neu-inset">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-[#E2E8F0]/75 text-[11px] font-bold uppercase tracking-wider text-[#1E293B] dark:bg-[#190C14] dark:text-[#EFE94E]">
                <tr>
                  <th className="px-3 py-2.5">Relation</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Occupation</th>
                  <th className="px-3 py-2.5">Organization</th>
                  <th className="px-3 py-2.5">Date of Birth</th>
                  <th className="px-3 py-2.5">ID / Passport Number</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD5E1]/60 dark:divide-white/10">
                {familyMembers.map((member, idx) => (
                  <tr key={idx} className="bg-transparent">
                    <td className="p-2">
                      <input
                        type="text"
                        value={member.relation}
                        onChange={(e) => updateFamilyRow(idx, 'relation', e.target.value)}
                        placeholder={idx === 0 ? 'FATHER' : 'MOTHER'}
                        className={`font-mono-tabular w-24 rounded-lg ${
                          isMissingVal(member.relation) ? missingBoxCls : 'neu-inset'
                        } px-2.5 py-1.5 text-xs font-semibold uppercase text-[#1E293B] dark:text-white`}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={member.name}
                        onChange={(e) => updateFamilyRow(idx, 'name', e.target.value)}
                        placeholder={idx === 0 ? 'JASIN AHAMED' : 'FARIA KATUN'}
                        className={tableInputCls(member.name, 'uppercase')}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={member.occupation}
                        onChange={(e) => updateFamilyRow(idx, 'occupation', e.target.value)}
                        placeholder={idx === 0 ? 'BUSINESSMAN' : 'HOUSEWIFE'}
                        className={tableInputCls(member.occupation, 'uppercase')}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={member.organization}
                        onChange={(e) => updateFamilyRow(idx, 'organization', e.target.value)}
                        placeholder={idx === 0 ? 'PERSONAL BUSINESS' : 'AT HOME'}
                        className={tableInputCls(member.organization, 'uppercase')}
                      />
                    </td>
                    <td className="p-2">
                      <SplitDateBoxes
                        compact
                        highlightMissing
                        value={member.dateOfBirth}
                        ariaLabelPrefix={`${member.relation || 'Parent'} Date of Birth`}
                        onChange={(nextIso) => updateFamilyRow(idx, 'dateOfBirth', nextIso)}
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={member.idOrPassportNumber}
                        onChange={(e) =>
                          updateFamilyRow(idx, 'idOrPassportNumber', e.target.value)
                        }
                        placeholder={idx === 0 ? 'AD058987' : 'AE55405'}
                        className={tableInputCls(member.idOrPassportNumber, 'uppercase')}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 rounded-xl neu-inset p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#EFE94E]">
                Father &amp; Mother Shared Contact (Identical Address, Tel &amp; Email)
              </p>
              <button
                type="button"
                onClick={() => {
                  updateFamilySharedContact('phone', form.phone);
                  updateFamilySharedContact('email', form.email);
                  updateFamilySharedContact('address', form.address);
                  onNotify('Synced Father & Mother contact from student contact.', 'success');
                }}
                className="neu-pill cursor-pointer rounded-xl px-3 py-1 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
              >
                Use Student Phone / Email / Address
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Parents Tel / Phone</label>
                <input
                  type="text"
                  value={familyMembers[0]?.phone || ''}
                  onChange={(e) => updateFamilySharedContact('phone', e.target.value)}
                  className={fieldCls(familyMembers[0]?.phone)}
                />
              </div>
              <div>
                <label className={labelCls}>Parents Email</label>
                <input
                  type="email"
                  value={familyMembers[0]?.email || ''}
                  onChange={(e) => updateFamilySharedContact('email', e.target.value)}
                  className={fieldCls(familyMembers[0]?.email)}
                />
              </div>
              <div>
                <label className={labelCls}>Parents Address</label>
                <input
                  type="text"
                  value={familyMembers[0]?.address || ''}
                  onChange={(e) => updateFamilySharedContact('address', e.target.value)}
                  className={fieldCls(familyMembers[0]?.address)}
                />
              </div>
            </div>
          </div>
        </section>

        {/* 5. Sponsor, Financial & Emergency Contact Information (Unified with Father's Info) */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div>
              <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                Sponsor, Financial &amp; Emergency Contact Information
              </h2>
              <p className="mt-0.5 text-xs text-[#475569] dark:text-[#E3AFC6]">
                All 3 sections (Sponsor Information, Financial Information, Emergency Contact Information) save identically from Father&apos;s record for offline forms &amp; portals.
              </p>
            </div>
            <button
              type="button"
              onClick={syncFinancialFromFather}
              className="neu-pill cursor-pointer rounded-xl px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
            >
              Sync from Father&apos;s Info
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={labelCls}>Sponsor / Supporter / Emergency Name</label>
              <input
                type="text"
                value={financialSupport.supporterName}
                onChange={(e) => updateUnifiedSponsorField('supporterName', e.target.value)}
                className={fieldCls(financialSupport.supporterName)}
              />
            </div>
            <div>
              <label className={labelCls}>Relationship</label>
              <input
                type="text"
                value={financialSupport.relation}
                onChange={(e) => updateUnifiedSponsorField('relation', e.target.value)}
                placeholder="FATHER"
                className={fieldCls(financialSupport.relation)}
              />
            </div>
            <div>
              <label className={labelCls}>Occupation</label>
              <input
                type="text"
                value={financialSupport.occupation}
                onChange={(e) => updateUnifiedSponsorField('occupation', e.target.value)}
                className={fieldCls(financialSupport.occupation)}
              />
            </div>
            <div>
              <label className={labelCls}>Work Unit / Employer</label>
              <input
                type="text"
                value={financialSupport.workUnit}
                onChange={(e) => updateUnifiedSponsorField('workUnit', e.target.value)}
                className={fieldCls(financialSupport.workUnit)}
              />
            </div>
            <div>
              <label className={labelCls}>Tel / Phone</label>
              <input
                type="text"
                value={financialSupport.phone}
                onChange={(e) => updateUnifiedSponsorField('phone', e.target.value)}
                className={fieldCls(financialSupport.phone)}
              />
            </div>
            <div>
              <label className={labelCls}>Email / WeChat</label>
              <input
                type="email"
                value={financialSupport.email}
                onChange={(e) => updateUnifiedSponsorField('email', e.target.value)}
                className={fieldCls(financialSupport.email)}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className={labelCls}>Address</label>
              <input
                type="text"
                value={financialSupport.address}
                onChange={(e) => updateUnifiedSponsorField('address', e.target.value)}
                className={fieldCls(financialSupport.address)}
              />
            </div>
          </div>

          {/* Unified Role Confirmation Strip */}
          <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {[
              { title: 'Sponsor Information', sub: 'Uses Father Record' },
              { title: 'Financial Support Information', sub: 'Uses Father Record' },
              { title: 'Emergency Contact Information', sub: 'Uses Father Record' },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-xl neu-inset px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                    {card.title}
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#EFE94E]">
                    {card.sub}
                  </span>
                </div>
                <p className="font-mono-tabular mt-1 truncate text-[11px] font-semibold text-[#1E293B] dark:text-white">
                  {financialSupport.supporterName || familyMembers[0]?.name || '—'} ({financialSupport.relation || 'FATHER'})
                </p>
                <p className="font-mono-tabular truncate text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                  {financialSupport.phone || '—'} · {financialSupport.email || '—'}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 6. Information of Referees (Always Defaulted to MALISHAEDU) */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
              Information of Referees
            </h2>
            <button
              type="button"
              onClick={() => {
                setReferee({ ...DEFAULT_REFEREE_PROFILE });
                onNotify('Referee reset to MALISHAEDU default.', 'success');
              }}
              className="neu-pill cursor-pointer rounded-xl px-3 py-1 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
            >
              Reset MALISHAEDU Default
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={labelCls}>Name / Organization</label>
              <input
                type="text"
                value={referee.name}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, name: e.target.value }))
                }
                className={fieldCls(referee.name)}
              />
            </div>
            <div>
              <label className={labelCls}>Institution</label>
              <input
                type="text"
                value={referee.institution}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, institution: e.target.value }))
                }
                className={fieldCls(referee.institution)}
              />
            </div>
            <div>
              <label className={labelCls}>Title / Relation</label>
              <input
                type="text"
                value={referee.title}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, title: e.target.value }))
                }
                className={fieldCls(referee.title)}
              />
            </div>
            <div>
              <label className={labelCls}>Tel / Phone</label>
              <input
                type="text"
                value={referee.phone}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, phone: e.target.value }))
                }
                className={fieldCls(referee.phone)}
              />
            </div>
            <div>
              <label className={labelCls}>Email</label>
              <input
                type="email"
                value={referee.email}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, email: e.target.value }))
                }
                className={fieldCls(referee.email)}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className={labelCls}>Address</label>
              <input
                type="text"
                value={referee.address}
                onChange={(e) =>
                  setReferee((prev) => ({ ...prev, address: e.target.value }))
                }
                className={fieldCls(referee.address)}
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </section>

        {/* 7. Medical & Non-Criminal Validity Compliance */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[#1E293B] dark:text-[#FFF0F6]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Medical &amp; Non-Criminal Document Validity
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Documents with less than 3 months remaining from today ({getTodayIsoDate()}) are flagged for renewal.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!documentValidity.some((d) => d.docKind === 'medical') && (
                <button
                  type="button"
                  onClick={() => addComplianceValidityDoc('medical')}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  <Plus className="h-3 w-3" /> Add Medical Date
                </button>
              )}
              {!documentValidity.some((d) => d.docKind === 'non_criminal') && (
                <button
                  type="button"
                  onClick={() => addComplianceValidityDoc('non_criminal')}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  <Plus className="h-3 w-3" /> Add Non-Criminal Date
                </button>
              )}
            </div>
          </div>

          {documentValidity.length === 0 ? (
            <p className="mt-3 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              No Medical or Non-Criminal validity dates recorded yet. Click &ldquo;Sync from Form / CV&rdquo; above or add dates manually.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
              {documentValidity.map((rec) => {
                const isDanger = rec.status === 'expired' || rec.status === 'expiring_soon';
                const isWarn = rec.status === 'date_missing';
                const badgeText =
                  rec.status === 'expired'
                    ? 'EXPIRED — UPDATE REQUIRED'
                    : rec.status === 'expiring_soon'
                    ? '< 3 MONTHS LEFT — UPDATE REQUIRED'
                    : rec.status === 'date_missing'
                    ? 'DATE MISSING'
                    : 'VALID (3+ MONTHS)';
                return (
                  <div
                    key={rec.docKind}
                    className={`rounded-xl border p-4 ${
                      isDanger
                        ? 'border-red-300 bg-red-50/60 dark:border-red-500/40 dark:bg-red-950/20'
                        : isWarn
                        ? 'border-amber-300 bg-amber-50/50 dark:border-amber-500/40 dark:bg-amber-950/20'
                        : 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-500/35 dark:bg-emerald-950/15'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-bold text-[#141414] dark:text-[#FFF0F6]">
                          {rec.docKind === 'medical' ? 'Medical Report' : 'Non-Criminal Certificate'}
                        </span>
                        {rec.fileName && (
                          <span className="ml-2 text-[11px] text-[#2E1320] dark:text-[#E3AFC6]">
                            ({rec.fileName})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                            isDanger
                              ? 'bg-red-600 text-white'
                              : isWarn
                              ? 'bg-amber-600 text-white'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {isDanger || isWarn ? (
                            <AlertTriangle className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {badgeText}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeComplianceValidityDoc(rec.docKind)}
                          aria-label="Remove validity record"
                          className="rounded p-1 text-[#2E1320] hover:bg-red-100 hover:text-red-700 dark:text-[#E3AFC6] dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="mt-1.5 text-xs font-medium text-[#141414] dark:text-[#FFF0F6]">
                      {rec.summaryText}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelCls}>Exam / Issue Date</label>
                        <div className="mt-1">
                          <SplitDateBoxes
                            compact
                            value={rec.issueDate}
                            ariaLabelPrefix={`${rec.docKind} Issue Date`}
                            onChange={(nextIso) =>
                              updateValidityRowDate(rec.docKind, 'issueDate', nextIso)
                            }
                          />
                        </div>
                      </div>
                      <div>
                        <label className={labelCls}>Valid Until / Expiry Date</label>
                        <div className="mt-1">
                          <SplitDateBoxes
                            compact
                            value={rec.expiryDate}
                            ariaLabelPrefix={`${rec.docKind} Expiry Date`}
                            onChange={(nextIso) =>
                              updateValidityRowDate(rec.docKind, 'expiryDate', nextIso)
                            }
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 8. English Proficiency Certificate */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-[#1E293B] dark:text-[#FFF0F6]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  English Proficiency Certificate
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Tracks Duolingo, IELTS, TOEFL, PTE, or MOI certificate type, test date, overall score, and individual subscores.
                </p>
              </div>
            </div>
            {englishProficiency ? (
              <button
                type="button"
                onClick={() => setEnglishProficiency(null)}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300"
              >
                <Trash2 className="h-3 w-3" /> Clear Record
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setEnglishProficiency(createEmptyEnglishProficiency())}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
              >
                <Plus className="h-3 w-3" /> Add English Certificate
              </button>
            )}
          </div>

          {!englishProficiency ? (
            <p className="mt-3 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              No English Proficiency Certificate stored yet. Upload/scan an English certificate or click &ldquo;Add English Certificate&rdquo;.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls}>Certificate Type</label>
                  <select
                    value={englishProficiency.testType}
                    onChange={(e) =>
                      updateEnglishField('testType', e.target.value as EnglishTestType)
                    }
                    className={fieldCls(englishProficiency.testType)}
                  >
                    <option value="DUOLINGO">DUOLINGO (DET)</option>
                    <option value="IELTS">IELTS</option>
                    <option value="TOEFL">TOEFL</option>
                    <option value="PTE">PTE ACADEMIC</option>
                    <option value="MOI">MEDIUM OF INSTRUCTION (MOI)</option>
                    <option value="OTHER">OTHER ENGLISH CERTIFICATE</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Test / Certificate Name</label>
                  <input
                    type="text"
                    value={englishProficiency.testName}
                    onChange={(e) => updateEnglishField('testName', e.target.value)}
                    placeholder="e.g. IELTS Academic / Duolingo English Test"
                    className={fieldCls(englishProficiency.testName)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Overall Score</label>
                  <input
                    type="text"
                    value={englishProficiency.overallScore}
                    onChange={(e) => updateEnglishField('overallScore', e.target.value)}
                    placeholder="e.g. 125 or 7.0"
                    className={fieldCls(englishProficiency.overallScore, 'font-bold')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Certificate / TRF No. &amp; CEFR</label>
                  <div className="mt-1 grid grid-cols-3 gap-1.5">
                    <input
                      type="text"
                      value={englishProficiency.certificateNumber || ''}
                      onChange={(e) => updateEnglishField('certificateNumber', e.target.value)}
                      placeholder="ID / TRF"
                      className={`font-mono-tabular col-span-2 rounded-xl ${
                        isMissingVal(englishProficiency.certificateNumber)
                          ? missingBoxCls
                          : 'neu-inset'
                      } px-2.5 py-1.5 text-sm text-[#1E293B] dark:text-white`}
                    />
                    <input
                      type="text"
                      value={englishProficiency.cefrLevel || ''}
                      onChange={(e) => updateEnglishField('cefrLevel', e.target.value)}
                      placeholder="B2/C1"
                      className="font-mono-tabular rounded-xl neu-inset px-2 py-1.5 text-sm uppercase text-[#1E293B] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Test / Certificate Issue Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      highlightMissing
                      value={englishProficiency.testDate}
                      ariaLabelPrefix="English Certificate Test Date"
                      onChange={(nextIso) => updateEnglishField('testDate', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Expiry / Valid Until Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={englishProficiency.expiryDate || ''}
                      ariaLabelPrefix="English Certificate Expiry Date"
                      onChange={(nextIso) => updateEnglishField('expiryDate', nextIso)}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl neu-inset p-3.5">
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#EFE94E]">
                  Separate Subscores Breakdown
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(englishProficiency.testType === 'DUOLINGO'
                    ? ([
                        { key: 'literacy', label: 'Literacy' },
                        { key: 'comprehension', label: 'Comprehension' },
                        { key: 'conversation', label: 'Conversation' },
                        { key: 'production', label: 'Production' },
                      ] as const)
                    : ([
                        { key: 'listening', label: 'Listening' },
                        { key: 'reading', label: 'Reading' },
                        { key: 'writing', label: 'Writing' },
                        { key: 'speaking', label: 'Speaking' },
                      ] as const)
                  ).map((sub) => (
                    <div key={sub.key}>
                      <label className={labelCls}>{sub.label}</label>
                      <input
                        type="text"
                        value={englishProficiency.subscores[sub.key] || ''}
                        onChange={(e) => updateEnglishSubscore(sub.key, e.target.value)}
                        placeholder="—"
                        className={fieldCls('ok')}
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-3">
                  <label className={labelCls}>Certificate Notes / Issuing Institution</label>
                  <input
                    type="text"
                    value={englishProficiency.notes || ''}
                    onChange={(e) => updateEnglishField('notes', e.target.value)}
                    placeholder="Optional notes (e.g. issuing school for MOI or test center)"
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 9. CSCA Score Report */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-[#1E293B] dark:text-[#FFF0F6]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  CSCA Score Report
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Tracks CSCA certificate number, test date, test center, verification code, and all subject scores.
                </p>
              </div>
            </div>
            {cscaScoreReport ? (
              <button
                type="button"
                onClick={() => setCscaScoreReport(null)}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300"
              >
                <Trash2 className="h-3 w-3" /> Clear Record
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCscaScoreReport(createEmptyCscaScoreReport())}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
              >
                <Plus className="h-3 w-3" /> Add CSCA Score Report
              </button>
            )}
          </div>

          {!cscaScoreReport ? (
            <p className="mt-3 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              No CSCA Score Report stored yet. Upload/scan a CSCA Score Report or click &ldquo;Add CSCA Score Report&rdquo;.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls}>Certificate Number</label>
                  <input
                    type="text"
                    value={cscaScoreReport.certificateNumber}
                    onChange={(e) => updateCscaField('certificateNumber', e.target.value)}
                    placeholder="e.g. CSCA100071727"
                    className={fieldCls(cscaScoreReport.certificateNumber, 'font-bold')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Test Center Code</label>
                  <input
                    type="text"
                    value={cscaScoreReport.testCenterCode || ''}
                    onChange={(e) => updateCscaField('testCenterCode', e.target.value)}
                    placeholder="e.g. G91001"
                    className={fieldCls(cscaScoreReport.testCenterCode)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Test Format</label>
                  <input
                    type="text"
                    value={cscaScoreReport.testFormat || ''}
                    onChange={(e) => updateCscaField('testFormat', e.target.value)}
                    placeholder="e.g. RHT"
                    className={fieldCls(cscaScoreReport.testFormat)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Verification Code</label>
                  <input
                    type="text"
                    value={cscaScoreReport.verificationCode || ''}
                    onChange={(e) => updateCscaField('verificationCode', e.target.value)}
                    placeholder="e.g. 954852"
                    className={fieldCls(cscaScoreReport.verificationCode)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className={labelCls}>Test Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      highlightMissing
                      value={cscaScoreReport.testDate}
                      ariaLabelPrefix="CSCA Test Date"
                      onChange={(nextIso) => updateCscaField('testDate', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Date of Issue</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={cscaScoreReport.issueDate || ''}
                      ariaLabelPrefix="CSCA Issue Date"
                      onChange={(nextIso) => updateCscaField('issueDate', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Issuing Authority</label>
                  <input
                    type="text"
                    value={cscaScoreReport.issuingAuthority || ''}
                    onChange={(e) => updateCscaField('issuingAuthority', e.target.value)}
                    placeholder="e.g. China Scholarship Council"
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="lg:col-span-2">
                  <label className={labelCls}>Full Name (Printed on Report)</label>
                  <input
                    type="text"
                    value={cscaScoreReport.fullName || ''}
                    onChange={(e) => updateCscaField('fullName', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Passport No.</label>
                  <input
                    type="text"
                    value={cscaScoreReport.passportNumber || ''}
                    onChange={(e) => updateCscaField('passportNumber', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Nationality</label>
                  <input
                    type="text"
                    value={cscaScoreReport.nationality || ''}
                    onChange={(e) => updateCscaField('nationality', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Gender</label>
                  <input
                    type="text"
                    value={cscaScoreReport.gender || ''}
                    onChange={(e) => updateCscaField('gender', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Date of Birth (Printed on Report)</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={cscaScoreReport.dateOfBirth || ''}
                      ariaLabelPrefix="CSCA Student Date of Birth"
                      onChange={(nextIso) => updateCscaField('dateOfBirth', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Verification Portal / Notes</label>
                  <input
                    type="text"
                    value={cscaScoreReport.notes || ''}
                    onChange={(e) => updateCscaField('notes', e.target.value)}
                    placeholder="e.g. Verified via www.csca.cn"
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="rounded-xl neu-inset p-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-[#EFE94E]">
                    Subject Scores Breakdown
                  </p>
                  <button
                    type="button"
                    onClick={addCscaSubjectRow}
                    className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                  >
                    <Plus className="h-3 w-3" /> Add Subject
                  </button>
                </div>

                {cscaScoreReport.subjects.length === 0 ? (
                  <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                    No subjects recorded yet. Click &ldquo;Add Subject&rdquo; to add a subject score.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {cscaScoreReport.subjects.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                        <div className="sm:col-span-5">
                          <label className={labelCls}>Subject</label>
                          <input
                            type="text"
                            value={row.subject}
                            onChange={(e) => updateCscaSubjectRow(idx, 'subject', e.target.value)}
                            placeholder="e.g. Mathematics / Physics"
                            className={fieldCls(row.subject)}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className={labelCls}>Exam Language</label>
                          <input
                            type="text"
                            value={row.language || ''}
                            onChange={(e) => updateCscaSubjectRow(idx, 'language', e.target.value)}
                            placeholder="e.g. English"
                            className={fieldCls('ok')}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className={labelCls}>Score</label>
                          <input
                            type="text"
                            value={row.score}
                            onChange={(e) => updateCscaSubjectRow(idx, 'score', e.target.value)}
                            placeholder="e.g. 82.5/100"
                            className={fieldCls(row.score, 'font-bold')}
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <button
                            type="button"
                            onClick={() => removeCscaSubjectRow(idx)}
                            aria-label="Remove subject row"
                            className="neu-pill inline-flex h-[34px] w-full cursor-pointer items-center justify-center rounded-xl text-red-600 hover:bg-red-50 dark:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 10. Chinese Study Certificate (Currently Studying in China) */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-[#1E293B] dark:text-[#FFF0F6]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  Chinese Study Certificate (Study in China)
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Current Chinese university, major, and study duration for students already studying in China.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2.5 rounded-xl neu-inset px-3 py-1">
                <span className="text-[11px] font-bold uppercase text-[#1E293B] dark:text-[#FFF0F6]">
                  In China:
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#1E293B] dark:text-white">
                  <input
                    type="checkbox"
                    checked={form.studentInChina === 'yes'}
                    onChange={() =>
                      updatePersonalField(
                        'studentInChina',
                        form.studentInChina === 'yes' ? '' : 'yes'
                      )
                    }
                    className="h-3.5 w-3.5 rounded accent-[#2563EB]"
                  />
                  <span>Yes</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#1E293B] dark:text-white">
                  <input
                    type="checkbox"
                    checked={form.studentInChina === 'no'}
                    onChange={() =>
                      updatePersonalField(
                        'studentInChina',
                        form.studentInChina === 'no' ? '' : 'no'
                      )
                    }
                    className="h-3.5 w-3.5 rounded accent-[#2563EB]"
                  />
                  <span>No</span>
                </label>
              </div>
              {chineseStudyCertificate ? (
                <button
                  type="button"
                  onClick={() => setChineseStudyCertificate(null)}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300"
                >
                  <Trash2 className="h-3 w-3" /> Clear Record
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setChineseStudyCertificate(createEmptyChineseStudyCertificate());
                    updatePersonalField('studentInChina', 'yes');
                  }}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  <Plus className="h-3 w-3" /> Add Chinese Study Certificate
                </button>
              )}
            </div>
          </div>

          {!chineseStudyCertificate ? (
            <p className="mt-3 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              No Chinese Study Certificate stored yet. Upload/scan a Chinese Study Certificate (在读证明) or click &ldquo;Add Chinese Study Certificate&rdquo;.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className={labelCls}>Chinese University Name</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.universityName}
                    onChange={(e) => updateChineseStudyField('universityName', e.target.value)}
                    placeholder="e.g. BEIHANG UNIVERSITY"
                    className={fieldCls(chineseStudyCertificate.universityName, 'font-bold')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Major / Program</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.major}
                    onChange={(e) => updateChineseStudyField('major', e.target.value)}
                    placeholder="e.g. COMPUTER SCIENCE AND TECHNOLOGY"
                    className={fieldCls(chineseStudyCertificate.major)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Study Duration</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.studyDuration}
                    onChange={(e) => updateChineseStudyField('studyDuration', e.target.value)}
                    placeholder="e.g. 2023-09-01 TO 2027-06-30"
                    className={fieldCls(chineseStudyCertificate.studyDuration)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Degree Level</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.degreeLevel || ''}
                    onChange={(e) => updateChineseStudyField('degreeLevel', e.target.value)}
                    placeholder="e.g. BACHELOR / CHINESE LANGUAGE"
                    className={fieldCls(chineseStudyCertificate.degreeLevel)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Student ID</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.studentId || ''}
                    onChange={(e) => updateChineseStudyField('studentId', e.target.value)}
                    className={fieldCls(chineseStudyCertificate.studentId)}
                  />
                </div>
                <div>
                  <label className={labelCls}>Certificate Number</label>
                  <input
                    type="text"
                    value={chineseStudyCertificate.certificateNumber || ''}
                    onChange={(e) => updateChineseStudyField('certificateNumber', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Enrollment / Start Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={chineseStudyCertificate.enrollmentDate || ''}
                      ariaLabelPrefix="China Study Enrollment Date"
                      onChange={(nextIso) => updateChineseStudyField('enrollmentDate', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Expected Graduation Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={chineseStudyCertificate.expectedGraduationDate || ''}
                      ariaLabelPrefix="China Study Expected Graduation Date"
                      onChange={(nextIso) =>
                        updateChineseStudyField('expectedGraduationDate', nextIso)
                      }
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Certificate Issue Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      value={chineseStudyCertificate.issueDate || ''}
                      ariaLabelPrefix="China Study Certificate Issue Date"
                      onChange={(nextIso) => updateChineseStudyField('issueDate', nextIso)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className={labelCls}>Notes (Faculty / Language / Remarks)</label>
                <input
                  type="text"
                  value={chineseStudyCertificate.notes || ''}
                  onChange={(e) => updateChineseStudyField('notes', e.target.value)}
                  placeholder="Optional remarks or faculty"
                  className={fieldCls('ok')}
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 11. China Visa / Residence Permit */}
        <section className="neu-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]/70 pb-2.5 dark:border-white/10">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#1E293B] dark:text-[#FFF0F6]" />
              <div>
                <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
                  China Visa / Residence Permit
                </h2>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Stores Chinese visa category (X1/X2/Residence Permit), visa number, issue &amp; expiry dates.
                </p>
              </div>
            </div>
            {chineseVisa ? (
              <button
                type="button"
                onClick={() => setChineseVisa(null)}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:text-red-300"
              >
                <Trash2 className="h-3 w-3" /> Clear Record
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setChineseVisa(createEmptyChineseVisa());
                  updatePersonalField('studentInChina', 'yes');
                }}
                className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
              >
                <Plus className="h-3 w-3" /> Add China Visa
              </button>
            )}
          </div>

          {!chineseVisa ? (
            <p className="mt-3 text-xs text-[#2E1320] dark:text-[#E3AFC6]">
              No China Visa / Residence Permit stored yet. Upload/scan a Chinese Visa or click &ldquo;Add China Visa&rdquo;.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls}>Visa Type / Category</label>
                  <input
                    type="text"
                    value={chineseVisa.visaType}
                    onChange={(e) => updateChineseVisaField('visaType', e.target.value)}
                    placeholder="e.g. X1 / X2 / RESIDENCE PERMIT"
                    className={fieldCls(chineseVisa.visaType, 'font-bold')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Visa / Permit Number</label>
                  <input
                    type="text"
                    value={chineseVisa.visaNumber}
                    onChange={(e) => updateChineseVisaField('visaNumber', e.target.value)}
                    placeholder="Visa / Permit No."
                    className={fieldCls(chineseVisa.visaNumber, 'font-bold')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Entries</label>
                  <input
                    type="text"
                    value={chineseVisa.entries || ''}
                    onChange={(e) => updateChineseVisaField('entries', e.target.value)}
                    placeholder="e.g. 01 / M (MULTIPLE)"
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Duration of Stay</label>
                  <input
                    type="text"
                    value={chineseVisa.durationOfStay || ''}
                    onChange={(e) => updateChineseVisaField('durationOfStay', e.target.value)}
                    placeholder="e.g. 000 / 180 DAYS"
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Visa Issue Date</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      highlightMissing
                      value={chineseVisa.issueDate}
                      ariaLabelPrefix="China Visa Issue Date"
                      onChange={(nextIso) => updateChineseVisaField('issueDate', nextIso)}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Visa Expiry Date (Valid Until)</label>
                  <div className="mt-1">
                    <SplitDateBoxes
                      highlightMissing
                      value={chineseVisa.expiryDate}
                      ariaLabelPrefix="China Visa Expiry Date"
                      onChange={(nextIso) => updateChineseVisaField('expiryDate', nextIso)}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls}>Passport No. on Visa</label>
                  <input
                    type="text"
                    value={chineseVisa.passportNumber || ''}
                    onChange={(e) => updateChineseVisaField('passportNumber', e.target.value)}
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Issuing Place</label>
                  <input
                    type="text"
                    value={chineseVisa.issuingPlace || ''}
                    onChange={(e) => updateChineseVisaField('issuingPlace', e.target.value)}
                    placeholder="e.g. DHAKA / BEIJING"
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Issuing Authority</label>
                  <input
                    type="text"
                    value={chineseVisa.issuingAuthority || ''}
                    onChange={(e) => updateChineseVisaField('issuingAuthority', e.target.value)}
                    placeholder="e.g. EXIT-ENTRY ADMIN"
                    className={fieldCls('ok')}
                  />
                </div>
                <div>
                  <label className={labelCls}>Notes / Remarks</label>
                  <input
                    type="text"
                    value={chineseVisa.notes || ''}
                    onChange={(e) => updateChineseVisaField('notes', e.target.value)}
                    placeholder="e.g. STUDY"
                    className={fieldCls('ok')}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-5 py-2 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}
        </section>
      </form>

      {/* University Applications */}
      <div className="neu-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif-display text-lg font-bold text-[#1E293B] dark:text-[#FFF0F6]">
            University Applications ({student.applications.length})
          </h2>
          <button
            type="button"
            onClick={() => setShowAddApp((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#EFE94E] px-3.5 py-1.5 text-xs font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Application
          </button>
        </div>

        {revealedApp && (
          <div className="mt-3 space-y-2 rounded-2xl neu-card p-4 text-xs text-[#1E293B] dark:text-[#FFF0F6]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="inline-flex items-center rounded-lg bg-[#EFE94E] px-2 py-0.5 font-bold text-[#141414] shadow-xs">
                  <KeyRound className="mr-1 inline h-3.5 w-3.5" />
                  {revealedApp.universityName}:
                </span>{' '}
                User <span className="font-mono-tabular font-bold">{revealedApp.portalUsername || '—'}</span> • Pass{' '}
                <span className="font-mono-tabular font-bold">{revealedApp.portalPassword || '—'}</span>
                {revealedApp.universityNotes && (
                  <p className="mt-1.5 whitespace-pre-line rounded-xl neu-inset px-2.5 py-1.5 text-[11px] font-medium text-[#1E293B] dark:text-[#FFF0F6]">
                    Note: {revealedApp.universityNotes}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadCrmExtensionZip(getFreshToken)}
                  className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-white"
                >
                  <Download className="h-3 w-3" />
                  Auto-Fill Extension (.zip)
                </button>
                {revealedApp.portalLaunchUrl && (
                  <a
                    href={revealedApp.portalLaunchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl border border-white/60 bg-[#EFE94E] px-3 py-1.5 text-[11px] font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95"
                  >
                    Open Portal <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            {revealedApp.extensionActive ? (
              <p className="rounded-xl border border-emerald-300/60 bg-emerald-100/80 px-3 py-1.5 text-[11px] font-semibold text-emerald-950">
                ✓ Auto-Login Extension (v{revealedApp.extensionVersion}) active — User ID &amp; Password fill automatically on the portal tab.
              </p>
            ) : (
              <p className="rounded-xl border border-[#E9AA35]/40 bg-[#F5EE9D]/70 px-3 py-1.5 text-[11px] text-[#141414]">
                <strong>1-Time Setup Required for Auto-Login:</strong> Click <strong>Auto-Fill Extension (.zip)</strong> → unzip → open{' '}
                <span className="font-mono-tabular rounded bg-white/80 px-1 font-bold text-[#141414]">chrome://extensions</span> → Developer Mode ON →{' '}
                <strong>Load unpacked</strong>, then click <strong>Open Portal</strong>.
              </p>
            )}
          </div>
        )}

        {showAddApp && (
          <form
            onSubmit={handleAddApplication}
            className="mt-4 grid grid-cols-1 gap-3 rounded-2xl neu-inset p-4 md:grid-cols-2"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <select
                  value={newAppUniId}
                  onChange={(e) => {
                    const nextId = e.target.value ? Number(e.target.value) : '';
                    void handleSelectNewUni(nextId);
                  }}
                  className="min-w-0 flex-1 rounded-xl neu-inset px-3 py-2 text-xs text-[#1E293B] dark:text-white"
                >
                  <option value="">Select University...</option>
                  {universities.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowQuickUniAdd((v) => !v)}
                  className="neu-pill shrink-0 cursor-pointer rounded-xl px-2.5 py-2 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  {showQuickUniAdd ? 'Cancel' : '+ Add New'}
                </button>
              </div>
              {showQuickUniAdd && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={quickUniName}
                    onChange={(e) => setQuickUniName(e.target.value)}
                    placeholder="New university name..."
                    className="min-w-0 flex-1 rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={savingQuickUni}
                    onClick={() => void handleQuickAddUniInStudent()}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-white/60 bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    {savingQuickUni ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    <span>Save</span>
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <select
                  value={newAppMajorId}
                  onChange={(e) => setNewAppMajorId(e.target.value ? Number(e.target.value) : '')}
                  className="min-w-0 flex-1 rounded-xl neu-inset px-3 py-2 text-xs text-[#1E293B] dark:text-white"
                >
                  <option value="">Select Major...</option>
                  {majors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowQuickMajorAdd((v) => !v)}
                  className="neu-pill shrink-0 cursor-pointer rounded-xl px-2.5 py-2 text-[11px] font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#F5EE9D]"
                >
                  {showQuickMajorAdd ? 'Cancel' : '+ Add New'}
                </button>
              </div>
              {showQuickMajorAdd && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={quickMajorName}
                    onChange={(e) => setQuickMajorName(e.target.value)}
                    placeholder="New major name..."
                    className="min-w-[120px] flex-1 rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                  />
                  <select
                    value={quickMajorDegree}
                    onChange={(e) => setQuickMajorDegree(e.target.value)}
                    className="rounded-xl neu-inset px-2 py-1.5 text-xs text-[#1E293B] dark:text-white"
                  >
                    <option value="Bachelor">Bachelor</option>
                    <option value="Master">Master</option>
                    <option value="PhD">PhD</option>
                    <option value="Diploma">Diploma</option>
                  </select>
                  <button
                    type="button"
                    disabled={savingQuickMajor}
                    onClick={() => void handleQuickAddMajorInStudent()}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-white/60 bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                  >
                    {savingQuickMajor ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    <span>Save</span>
                  </button>
                </div>
              )}
            </div>

            {extraAppAccounts.length > 0 && primaryAppCreds && (
              <div className="md:col-span-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                  Excel Logins:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNewAppPortalUrl(primaryAppCreds.portalUrl);
                    setNewAppUser(primaryAppCreds.username);
                    setNewAppPass(primaryAppCreds.password);
                  }}
                  className="neu-pill cursor-pointer rounded-lg px-2 py-0.5 text-[10px] font-semibold text-[#1E293B] dark:text-white"
                >
                  Primary
                </button>
                {extraAppAccounts.map((acc, idx) => (
                  <button
                    key={`${acc.label}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (acc.portalUrl) setNewAppPortalUrl(acc.portalUrl);
                      setNewAppUser(acc.username || '');
                      setNewAppPass(acc.password || '');
                    }}
                    className="neu-pill cursor-pointer rounded-lg px-2 py-0.5 text-[10px] font-semibold text-[#1E293B] dark:text-white"
                  >
                    {acc.label || `Account #${idx + 2}`}
                  </button>
                ))}
              </div>
            )}

            <div className="md:col-span-2 grid grid-cols-2 gap-1.5 rounded-xl neu-tray p-1.5">
              <button
                type="button"
                onClick={() => setNewAppPortalMode('online')}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  newAppPortalMode === 'online'
                    ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                    : 'text-[#475569] dark:text-[#E3AFC6]'
                }`}
              >
                Online Portal Login
              </button>
              <button
                type="button"
                onClick={() => setNewAppPortalMode('offline_only')}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  newAppPortalMode === 'offline_only'
                    ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                    : 'text-[#475569] dark:text-[#E3AFC6]'
                }`}
              >
                Offline Form Only (No Portal)
              </button>
            </div>

            {newAppPortalMode === 'offline_only' ? (
              <p className="md:col-span-2 rounded-xl border border-[#E9AA35]/40 bg-[#F5EE9D]/70 px-3 py-2 text-[11px] text-[#141414]">
                Saved without an online login portal (Offline Form Only). You can add or update portal login details anytime using <strong>Edit Portal</strong> below.
              </p>
            ) : (
              <>
                <input
                  type="url"
                  value={newAppPortalUrl}
                  onChange={(e) => setNewAppPortalUrl(e.target.value)}
                  placeholder="Portal URL (optional)"
                  className="rounded-xl neu-inset px-3 py-2 text-xs text-[#1E293B] dark:text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div className="relative">
                    <input
                      type="text"
                      value={newAppUser}
                      onChange={(e) => setNewAppUser(e.target.value)}
                      placeholder="Portal Username"
                      className="w-full rounded-xl neu-inset px-3 py-2 text-xs text-[#1E293B] dark:text-white"
                    />
                    {loadingUniCreds && (
                      <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#2563EB]" />
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showNewAppPass ? 'text' : 'password'}
                      value={newAppPass}
                      onChange={(e) => setNewAppPass(e.target.value)}
                      placeholder="Portal Password"
                      className="w-full rounded-xl neu-inset py-2 pl-3 pr-8 text-xs text-[#1E293B] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewAppPass((v) => !v)}
                      aria-label={showNewAppPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#475569] dark:text-[#E3AFC6]"
                    >
                      {showNewAppPass ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}
            <div className="md:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddApp(false)}
                className="neu-pill cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-xl border border-white/60 bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
              >
                Save Application
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 space-y-3">
          {student.applications.map((app) => {
            const isOfflineOnly = !app.portalUrl && !app.hasCredentials;
            const isEditing = editingAppId === app.id;
            return (
              <div
                key={app.id}
                className="rounded-2xl neu-inset p-4"
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <p className="font-semibold text-[#1E293B] dark:text-[#FFF0F6]">
                      {app.universityName}
                    </p>
                    <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                      {app.majorName}
                      {isOfflineOnly ? (
                        <span className="ml-2 inline-flex items-center gap-1 rounded-md bg-[#F5EE9D] px-1.5 py-0.5 text-[11px] font-semibold text-[#141414]">
                          Offline Form Only (No Portal)
                        </span>
                      ) : (
                        app.hasCredentials && (
                          <span className="ml-2 inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <Lock className="h-3 w-3" /> Encrypted credentials stored
                          </span>
                        )
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={app.status}
                      onChange={(e) =>
                        handleStatusChange(app.id, e.target.value as ApplicationStatus)
                      }
                      aria-label={`Status for ${app.universityName}`}
                      className="rounded-xl neu-inset px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] dark:text-white"
                    >
                      {APPLICATION_STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleStartEditApp(app)}
                      className="neu-pill inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] transition hover:text-[#2563EB] dark:text-[#FFF0F6]"
                    >
                      <Pencil className="h-3 w-3" />
                      {isEditing ? 'Close' : isOfflineOnly ? 'Add Portal / Edit' : 'Edit Portal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrossCheckAppId(app.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-white/60 bg-[#E9AA35]/20 px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] shadow-xs transition hover:bg-[#E9AA35]/35 dark:border-white/15 dark:text-[#F5EE9D]"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      Cross-Check
                    </button>
                    <button
                      type="button"
                      disabled={applyingOfflineAppId === app.id}
                      onClick={() => handleRevealAndOpen(app.id, app.portalUrl, isOfflineOnly)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/60 bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:bg-[#1d4ed8] disabled:opacity-60 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                    >
                      {applyingOfflineAppId === app.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isOfflineOnly ? (
                        <Download className="h-3.5 w-3.5" />
                      ) : (
                        <ExternalLink className="h-3.5 w-3.5" />
                      )}
                      {applyingOfflineAppId === app.id ? 'Auto-Filling...' : 'Apply'}
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <form
                    onSubmit={(e) => void handleSaveEditApp(e, app.id)}
                    className="mt-3 grid grid-cols-1 gap-2.5 border-t border-[#CBD5E1]/70 pt-3 md:grid-cols-2 dark:border-white/10"
                  >
                    <select
                      value={editAppUniId}
                      onChange={(e) =>
                        setEditAppUniId(e.target.value ? Number(e.target.value) : '')
                      }
                      aria-label="Edit university"
                      className="rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                    >
                      {universities.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={editAppMajorId}
                      onChange={(e) =>
                        setEditAppMajorId(e.target.value ? Number(e.target.value) : '')
                      }
                      aria-label="Edit major"
                      className="rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                    >
                      {majors.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.degreeLevel})
                        </option>
                      ))}
                    </select>

                    <div className="md:col-span-2 grid grid-cols-2 gap-1.5 rounded-xl neu-tray p-1.5">
                      <button
                        type="button"
                        onClick={() => setEditAppPortalMode('online')}
                        className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                          editAppPortalMode === 'online'
                            ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                            : 'text-[#475569] dark:text-[#E3AFC6]'
                        }`}
                      >
                        Online Portal Login
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditAppPortalMode('offline_only')}
                        className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                          editAppPortalMode === 'offline_only'
                            ? 'neu-pill text-[#2563EB] dark:bg-[#FF8EB4] dark:text-[#141414]'
                            : 'text-[#475569] dark:text-[#E3AFC6]'
                        }`}
                      >
                        Offline Form Only (No Portal)
                      </button>
                    </div>

                    {editAppPortalMode === 'online' && (
                      <>
                        <input
                          type="url"
                          value={editAppPortalUrl}
                          onChange={(e) => setEditAppPortalUrl(e.target.value)}
                          placeholder="Portal URL (e.g. https://apply.university.edu.cn/)"
                          className="rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editAppUser}
                            onChange={(e) => setEditAppUser(e.target.value)}
                            placeholder="Portal Username"
                            className="rounded-xl neu-inset px-2.5 py-1.5 text-xs text-[#1E293B] dark:text-white"
                          />
                          <div className="relative">
                            <input
                              type={showEditAppPass ? 'text' : 'password'}
                              value={editAppPass}
                              onChange={(e) => setEditAppPass(e.target.value)}
                              placeholder="Portal Password"
                              className="w-full rounded-xl neu-inset py-1.5 pl-2.5 pr-7 text-xs text-[#1E293B] dark:text-white"
                            />
                            <button
                              type="button"
                              onClick={() => setShowEditAppPass((v) => !v)}
                              aria-label={showEditAppPass ? 'Hide password' : 'Show password'}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#475569] dark:text-[#E3AFC6]"
                            >
                              {showEditAppPass ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="md:col-span-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingAppId(null)}
                        className="neu-pill cursor-pointer rounded-xl px-3 py-1 text-xs font-semibold text-[#1E293B] dark:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingAppEdit}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-white/60 bg-[#2563EB] px-3 py-1 text-xs font-semibold text-white shadow-xs disabled:opacity-50 dark:border-transparent dark:bg-[#FF8EB4] dark:text-[#141414]"
                      >
                        {savingAppEdit ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Save className="h-3 w-3" />
                        )}
                        Save Update
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <CrossCheckModal
        studentId={crossCheckAppId ? student.id : null}
        initialStudent={{
          ...student,
          ...form,
          educationHistory,
          familyMembers,
        }}
        initialApplicationId={typeof crossCheckAppId === 'number' ? crossCheckAppId : null}
        onClose={() => setCrossCheckAppId(null)}
        onNotify={onNotify}
      />

      {/* Portfolio Extension Sync Key Modal */}
      {syncKeyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          onClick={() => setSyncKeyOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-3xl neu-card p-6 text-[#1E293B] dark:text-[#FFF0F6]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#CBD5E1]/70 pb-3 dark:border-white/10">
              <div>
                <p className="inline-flex items-center gap-1.5 rounded-lg bg-[#EFE94E] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#141414] shadow-xs">
                  <Key className="h-3 w-3" />
                  External Extension Sync Key
                </p>
                <h3 className="font-serif-display mt-1.5 text-lg font-bold">
                  {displayName}
                </h3>
                <p className="text-xs text-[#475569] dark:text-[#E3AFC6]">
                  Paste this key or direct sync URL into any extension to fetch this student&apos;s complete portfolio JSON.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSyncKeyOpen(false)}
                aria-label="Close Sync Key modal"
                className="neu-pill cursor-pointer rounded-xl p-1.5 text-[#1E293B] hover:text-[#2563EB] dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {generatingSyncKey && !syncKeyData ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold">
                <Loader2 className="h-4 w-4 animate-spin" />
                Generating signed Portfolio Sync Key...
              </div>
            ) : syncKeyData ? (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                    Portfolio Sync Key (90 days valid)
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={syncKeyData.key}
                      onFocus={(e) => e.currentTarget.select()}
                      className="font-mono-tabular w-full rounded-xl neu-inset px-3 py-2 text-[11px] text-[#1E293B] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void copyTextSafe(syncKeyData.key).then((ok) => {
                          if (ok) {
                            setCopiedKeyField('key');
                            setTimeout(() => setCopiedKeyField(null), 1800);
                            onNotify('Portfolio Sync Key copied!', 'success');
                          }
                        });
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-white/60 bg-[#EFE94E] px-3 py-2 font-bold text-[#141414] shadow-[4px_4px_10px_rgba(145,160,185,0.45)] transition hover:brightness-95"
                    >
                      {copiedKeyField === 'key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKeyField === 'key' ? 'Copied' : 'Copy Key'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#E3AFC6]">
                    Direct Sync URL (1-Step Fetch for Any Extension)
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={syncKeyData.directUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="font-mono-tabular w-full rounded-xl neu-inset px-3 py-2 text-[11px] text-[#1E293B] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void copyTextSafe(syncKeyData.directUrl).then((ok) => {
                          if (ok) {
                            setCopiedKeyField('url');
                            setTimeout(() => setCopiedKeyField(null), 1800);
                            onNotify('Direct Sync URL copied!', 'success');
                          }
                        });
                      }}
                      className="neu-pill inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-3 py-2 font-bold text-[#1E293B] transition hover:text-[#2563EB] dark:text-white"
                    >
                      {copiedKeyField === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKeyField === 'url' ? 'Copied' : 'Copy URL'}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl neu-inset p-3">
                  <p className="font-bold text-[#1E293B] dark:text-[#EFE94E]">
                    Extension Integration Example (CORS Open)
                  </p>
                  <pre className="font-mono-tabular mt-1.5 overflow-x-auto text-[10px] leading-relaxed text-[#475569] dark:text-[#E3AFC6]">{`const res = await fetch("${syncKeyData.endpoint}", {
  headers: { "X-Portfolio-Key": YOUR_KEY }
});
const { portfolio } = await res.json();`}</pre>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-[#475569] dark:text-[#E3AFC6]">
                    Expires: {new Date(syncKeyData.expiresAt).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    disabled={generatingSyncKey}
                    onClick={() => void handleGenerateSyncKey(false)}
                    className="neu-pill inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:text-[#2563EB] disabled:opacity-50 dark:text-white"
                  >
                    <RefreshCw className={`h-3 w-3 ${generatingSyncKey ? 'animate-spin' : ''}`} />
                    Regenerate Key
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </motion.div>
  );
}
