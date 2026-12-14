import vm from 'node:vm';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { generateAutofillExtensionZip } from '../server/extensionBuilder';
import {
  deriveCountryCode,
  deriveNativeLanguage,
  derivePortalAccountPassword,
  deriveUniversityShortCode,
  resolveFromPortalTemplateCache,
  saveLearnedPortalMappings,
} from '../server/extensionFieldMapper';

class MiniElement {
  tagName: string;
  id = '';
  name = '';
  type = '';
  placeholder = '';
  className = '';
  value = '';
  disabled = false;
  colSpan = 1;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: MiniElement[] = [];
  parentElement: MiniElement | null = null;
  options: Array<{ value: string; text: string; textContent: string; disabled: boolean }> = [];
  selectedIndex = 0;
  private _text = '';
  private listeners: Record<string, Array<(ev?: unknown) => void>> = {};
  onclick: ((ev?: unknown) => void) | null = null;

  constructor(tagName: string, attrs?: Record<string, string>) {
    this.tagName = tagName.toUpperCase();
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        this.setAttribute(k, v);
      }
    }
  }

  get isConnected(): boolean {
    let cur: MiniElement | null = this;
    while (cur) {
      if (cur.tagName === 'HTML' || cur.tagName === 'BODY') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get cellIndex(): number {
    if (!this.parentElement) return -1;
    return this.parentElement.children.indexOf(this);
  }

  get previousElementSibling(): MiniElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return [this._text, ...this.children.map((c) => c.textContent)].filter(Boolean).join(' ');
  }

  set textContent(val: string) {
    this._text = val;
  }

  get text(): string {
    return this.textContent;
  }

  get innerText(): string {
    return this.textContent;
  }

  setAttribute(k: string, v: string) {
    this.attributes[k] = v;
    if (k === 'id') this.id = v;
    if (k === 'name') this.name = v;
    if (k === 'type') this.type = v;
    if (k === 'placeholder') this.placeholder = v;
    if (k === 'class') this.className = v;
    if (k === 'colspan') this.colSpan = Number(v) || 1;
  }

  getAttribute(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }

  hasAttribute(k: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.attributes, k);
  }

  removeAttribute(k: string) {
    delete this.attributes[k];
  }

  appendChild(child: MiniElement): MiniElement {
    child.parentElement = this;
    this.children.push(child);
    if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
      const opt = {
        value: child.attributes.value ?? child.textContent,
        text: child.textContent,
        textContent: child.textContent,
        disabled: child.disabled,
      };
      this.options.push(opt);
      if (this.options.length === 1) {
        this.value = opt.value;
        this.selectedIndex = 0;
      }
    }
    return child;
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  contains(other: MiniElement | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  getBoundingClientRect() {
    return { width: 120, height: 28, top: 0, left: 0, right: 120, bottom: 28 };
  }

  focus() {}

  click() {
    if (this.onclick) this.onclick();
    this.dispatchEvent({ type: 'click', bubbles: true });
  }

  addEventListener(type: string, fn: (ev?: unknown) => void) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  dispatchEvent(ev: { type: string; bubbles?: boolean }) {
    for (const fn of this.listeners[ev.type] || []) {
      fn(ev);
    }
  }

  private matchesSingle(sel: string): boolean {
    const s = sel.trim();
    if (!s) return false;
    if (s === '*') return true;
    // Attribute selector e.g. input[type="password"] or [data-row]
    const attrParts = s.match(/\[([^\]]+)\]/g) || [];
    let base = s;
    for (const ap of attrParts) {
      base = base.replace(ap, '');
      const inner = ap.slice(1, -1);
      const eqMatch = inner.match(/^([a-z0-9_-]+)\s*([*^$~|]?=)\s*["']?([^"']*)["']?$/i);
      if (eqMatch) {
        const [, attr, op, expected] = eqMatch;
        const actual = attr === 'type' ? this.type : (this.getAttribute(attr) ?? '');
        if (op === '=' && actual.toLowerCase() !== expected.toLowerCase()) return false;
        if (op === '*=' && !actual.toLowerCase().includes(expected.toLowerCase())) return false;
      } else if (!this.hasAttribute(inner)) {
        return false;
      }
    }
    const notParts = base.match(/:not\(([^)]+)\)/g) || [];
    for (const np of notParts) {
      base = base.replace(np, '');
      const innerSel = np.slice(5, -1);
      if (this.matchesSingle(innerSel)) return false;
    }
    if (base.startsWith('.')) {
      return this.className.split(/\s+/).includes(base.slice(1));
    }
    if (base.startsWith('#')) {
      return this.id === base.slice(1);
    }
    if (!base) return true;
    const dotIdx = base.indexOf('.');
    if (dotIdx > 0) {
      const tag = base.slice(0, dotIdx).toUpperCase();
      const cls = base.slice(dotIdx + 1);
      return this.tagName === tag && this.className.split(/\s+/).includes(cls);
    }
    return this.tagName === base.toUpperCase();
  }

  matches(selector: string): boolean {
    const parts = selector.split(',').map((p) => p.trim()).filter(Boolean);
    return parts.some((p) => {
      if (p.includes(' ')) {
        const tokens = p.split(/\s+/);
        const last = tokens[tokens.length - 1];
        if (!this.matchesSingle(last)) return false;
        let cur = this.parentElement;
        for (let i = tokens.length - 2; i >= 0; i--) {
          while (cur && !cur.matchesSingle(tokens[i])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
        return true;
      }
      return this.matchesSingle(p);
    });
  }

  closest(selector: string): MiniElement | null {
    let cur: MiniElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (node: MiniElement) => {
      for (const ch of node.children) {
        if (ch.matches(selector)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

async function loadContentJsFromZip(): Promise<string> {
  const zipBuf = generateAutofillExtensionZip({
    apiOrigin: 'https://crm.example.com',
    extToken: 'ext_test',
  });
  const zip = await JSZip.loadAsync(zipBuf);
  const contentJs = await zip.file('content.js')!.async('string');
  return contentJs;
}

describe('Chrome Extension dynamic multi-row portal autofill & UniApply (v1.4.0)', () => {
  it('compiles popup.js, background.js, and content.js cleanly and includes UniApply boarding-pass UI', async () => {
    const zipBuf = generateAutofillExtensionZip({
      apiOrigin: 'https://crm.example.com',
      extToken: 'ext_test',
    });
    const zip = await JSZip.loadAsync(zipBuf);
    const popupHtml = await zip.file('popup.html')!.async('string');
    const popupJs = await zip.file('popup.js')!.async('string');
    const backgroundJs = await zip.file('background.js')!.async('string');
    const contentJs = await zip.file('content.js')!.async('string');

    expect(() => new vm.Script(popupJs)).not.toThrow();
    expect(() => new vm.Script(backgroundJs)).not.toThrow();
    expect(() => new vm.Script(contentJs)).not.toThrow();

    expect(popupHtml).toContain('Uni</span><span class="brand-apply">Apply</span>');
    expect(popupHtml).toContain('studentSelect');
    expect(popupHtml).toContain('originCode');
    expect(popupHtml).toContain('destCode');
    expect(popupHtml).toContain('progressSegments');
    expect(popupHtml).toContain('playBtn');
    expect(popupHtml).toContain('stopBtn');
    expect(popupHtml).toContain('uploadBtn');

    expect(deriveCountryCode('Bangladesh')).toBe('BGD');
    expect(deriveCountryCode('Iran')).toBe('IRN');
    expect(deriveUniversityShortCode('Beihang University')).toBe('BUAA');
    expect(deriveUniversityShortCode('Guilin University of Electronic Technology')).toBe('GUET');

    expect(contentJs).toContain('fillDynamicSections');
    expect(contentJs).toContain('waitForNewRow');
    expect(contentJs).toContain('runSmartPortalAutoFill');
    expect(contentJs).toContain('classifyPortalPage');
    expect(contentJs).toContain('crm-autofill-start-btn');
    expect(contentJs).toContain('crm-autofill-stop-btn');
    expect(contentJs).toContain('1.5.0');
  });

  it('fills row 0 then clicks section Add and fills newly mounted rows strictly scoped, skipping empty optional sections', async () => {
    const contentJs = await loadContentJsFromZip();

    const htmlEl = new MiniElement('html');
    const body = new MiniElement('body');
    htmlEl.appendChild(body);
    const form = new MiniElement('form');
    body.appendChild(form);

    // Flat top-level field outside dynamic sections
    const flatGroup = new MiniElement('div', { class: 'form-group' });
    const flatPhoneLbl = new MiniElement('label', { for: 'applicant_phone' });
    flatPhoneLbl.textContent = 'Applicant Phone';
    const flatPhoneInput = new MiniElement('input', { id: 'applicant_phone', name: 'phone', type: 'text' });
    flatGroup.appendChild(flatPhoneLbl);
    flatGroup.appendChild(flatPhoneInput);
    form.appendChild(flatGroup);

    // 1) Family Members section (table-based, starts with 1 row, Add button mounts new <tr> asynchronously)
    const familyCard = new MiniElement('div', { class: 'card' });
    const familyHeader = new MiniElement('div', { class: 'card-header' });
    const familyTitle = new MiniElement('h3');
    familyTitle.textContent = 'Family Members';
    const familyAddBtn = new MiniElement('button', { type: 'button', id: 'add-family-btn' });
    familyAddBtn.textContent = '+ Add';
    familyHeader.appendChild(familyTitle);
    familyHeader.appendChild(familyAddBtn);
    familyCard.appendChild(familyHeader);

    const familyTable = new MiniElement('table');
    const familyThead = new MiniElement('thead');
    const familyHeadTr = new MiniElement('tr');
    for (const h of ['Relation', 'Name', 'Occupation', 'Company/Institution', 'Tel&Email']) {
      const th = new MiniElement('th');
      th.textContent = h;
      familyHeadTr.appendChild(th);
    }
    familyThead.appendChild(familyHeadTr);
    familyTable.appendChild(familyThead);
    const familyTbody = new MiniElement('tbody');
    familyTable.appendChild(familyTbody);
    familyCard.appendChild(familyTable);
    form.appendChild(familyCard);

    let familyAddClicks = 0;
    const createFamilyRow = () => {
      const tr = new MiniElement('tr');
      const tdRel = new MiniElement('td');
      const selRel = new MiniElement('select');
      for (const optVal of ['', 'Father', 'Mother', 'Sister']) {
        const opt = new MiniElement('option', { value: optVal });
        opt.textContent = optVal || 'Please select';
        selRel.appendChild(opt);
      }
      tdRel.appendChild(selRel);

      const tdName = new MiniElement('td');
      const inpName = new MiniElement('input', { type: 'text' });
      tdName.appendChild(inpName);

      const tdOcc = new MiniElement('td');
      const inpOcc = new MiniElement('input', { type: 'text' });
      tdOcc.appendChild(inpOcc);

      const tdOrg = new MiniElement('td');
      const inpOrg = new MiniElement('input', { type: 'text' });
      tdOrg.appendChild(inpOrg);

      const tdTel = new MiniElement('td');
      const inpTel = new MiniElement('input', { type: 'text' });
      tdTel.appendChild(inpTel);

      tr.appendChild(tdRel);
      tr.appendChild(tdName);
      tr.appendChild(tdOcc);
      tr.appendChild(tdOrg);
      tr.appendChild(tdTel);
      return tr;
    };
    familyTbody.appendChild(createFamilyRow()); // row 0 initially mounted
    familyAddBtn.onclick = () => {
      familyAddClicks++;
      setTimeout(() => {
        familyTbody.appendChild(createFamilyRow());
      }, 25);
    };

    // 2) Education Experience section (div/card-row based, starts with 1 row + Add button)
    const eduCard = new MiniElement('div', { class: 'card' });
    const eduTitle = new MiniElement('h3');
    eduTitle.textContent = 'Education Experience';
    const eduList = new MiniElement('div', { class: 'edu-list' });
    const eduAddBtn = new MiniElement('button', { type: 'button', id: 'add-edu-btn' });
    eduAddBtn.textContent = 'Add Row';
    eduCard.appendChild(eduTitle);
    eduCard.appendChild(eduList);
    eduCard.appendChild(eduAddBtn);
    form.appendChild(eduCard);

    let eduAddClicks = 0;
    const createEduRow = () => {
      const row = new MiniElement('div', { class: 'form-row' });

      const gStart = new MiniElement('div', { class: 'form-group' });
      const lStart = new MiniElement('label');
      lStart.textContent = 'Start Date';
      const iStart = new MiniElement('input', { type: 'date' });
      gStart.appendChild(lStart);
      gStart.appendChild(iStart);

      const gEnd = new MiniElement('div', { class: 'form-group' });
      const lEnd = new MiniElement('label');
      lEnd.textContent = 'End Date';
      const iEnd = new MiniElement('input', { type: 'date' });
      gEnd.appendChild(lEnd);
      gEnd.appendChild(iEnd);

      const gSchool = new MiniElement('div', { class: 'form-group' });
      const lSchool = new MiniElement('label');
      lSchool.textContent = 'Graduation School';
      const iSchool = new MiniElement('input', { type: 'text' });
      gSchool.appendChild(lSchool);
      gSchool.appendChild(iSchool);

      const gMajor = new MiniElement('div', { class: 'form-group' });
      const lMajor = new MiniElement('label');
      lMajor.textContent = 'Major';
      const iMajor = new MiniElement('input', { type: 'text' });
      gMajor.appendChild(lMajor);
      gMajor.appendChild(iMajor);

      row.appendChild(gStart);
      row.appendChild(gEnd);
      row.appendChild(gSchool);
      row.appendChild(gMajor);
      return row;
    };
    eduList.appendChild(createEduRow());
    eduAddBtn.onclick = () => {
      eduAddClicks++;
      setTimeout(() => {
        eduList.appendChild(createEduRow());
      }, 25);
    };

    // 3) Optional Work Experience section (empty in student CRM -> must NEVER click Add!)
    const workCard = new MiniElement('div', { class: 'card' });
    const workTitle = new MiniElement('h3');
    workTitle.textContent = 'Work Experience';
    const workRow0 = new MiniElement('div', { class: 'form-row' });
    const workGrp = new MiniElement('div', { class: 'form-group' });
    const workLbl = new MiniElement('label');
    workLbl.textContent = 'Company';
    const workCompanyInput = new MiniElement('input', { type: 'text' });
    workGrp.appendChild(workLbl);
    workGrp.appendChild(workCompanyInput);
    const workGrpPos = new MiniElement('div', { class: 'form-group' });
    const workPosLbl = new MiniElement('label');
    workPosLbl.textContent = 'Position';
    const workPosInput = new MiniElement('input', { type: 'text' });
    workGrpPos.appendChild(workPosLbl);
    workGrpPos.appendChild(workPosInput);
    workRow0.appendChild(workGrp);
    workRow0.appendChild(workGrpPos);
    const workAddBtn = new MiniElement('button', { type: 'button', id: 'add-work-btn' });
    workAddBtn.textContent = 'Add';
    workCard.appendChild(workTitle);
    workCard.appendChild(workRow0);
    workCard.appendChild(workAddBtn);
    form.appendChild(workCard);

    let workAddClicks = 0;
    workAddBtn.onclick = () => {
      workAddClicks++;
    };

    const windowListeners: Array<(ev: { source: unknown; data: unknown }) => void> = [];
    const mockDocument = {
      title: 'Beihang University Portal',
      documentElement: htmlEl,
      body,
      getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
      querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
      querySelector: (sel: string) => htmlEl.querySelector(sel),
      createElement: (tag: string) => new MiniElement(tag),
    };

    const mockWindow: Record<string, unknown> = {
      top: null as unknown,
      self: null as unknown,
      location: { origin: 'https://portal.buaa.edu.cn', hash: '' },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      addEventListener: (_type: string, fn: (ev: { source: unknown; data: unknown }) => void) => {
        windowListeners.push(fn);
      },
      postMessage: (data: unknown) => {
        for (const fn of windowListeners) fn({ source: mockWindow, data });
      },
    };
    mockWindow.top = mockWindow;
    mockWindow.self = mockWindow;

    const sandbox: Record<string, unknown> = {
      window: mockWindow,
      document: mockDocument,
      CSS: { escape: (s: string) => s },
      URLSearchParams,
      Event: class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      },
      KeyboardEvent: class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      },
      HTMLInputElement: function HTMLInputElement() {},
      HTMLTextAreaElement: function HTMLTextAreaElement() {},
      HTMLSelectElement: function HTMLSelectElement() {},
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      chrome: {
        runtime: {
          onMessage: { addListener: () => {} },
          sendMessage: () => {},
          lastError: null,
        },
        storage: {
          local: {
            get: (_keys: unknown, cb: (r: Record<string, unknown>) => void) => cb({}),
            set: (_v: unknown, cb?: () => void) => cb && cb(),
          },
        },
      },
    };

    vm.createContext(sandbox);
    vm.runInContext(contentJs, sandbox);

    const profilePayload = {
      contact: { phone: '+8801711000000', email: 'student@example.com' },
      familyMembers: [
        {
          relation: 'FATHER',
          name: 'MD SALIM KHAN',
          occupation: 'ENGINEER',
          organization: 'APEX CORP',
          phone: '+8801711000001',
          email: 'father@example.com',
        },
        {
          relation: 'MOTHER',
          name: 'FATEMA BEGUM',
          occupation: 'TEACHER',
          organization: 'CITY HIGH SCHOOL',
          phone: '+8801711000002',
          email: 'mother@example.com',
        },
        {
          relation: 'SISTER',
          name: 'NUSRAT KHAN',
          occupation: 'STUDENT',
          organization: 'DU',
          phone: '+8801711000003',
          email: 'sister@example.com',
        },
      ],
      education: {
        institutionName: 'DHAKA COLLEGE',
        subjectMajor: 'SCIENCE',
        history: [
          {
            universityName: 'DHAKA COLLEGE',
            major: 'SCIENCE',
            studyDuration: '2023-09-01 to 2026-06-30',
            educationStatus: 'SENIOR HIGH',
          },
          {
            universityName: 'IDEAL SCHOOL',
            major: 'GENERAL',
            studyDuration: '2020-09-01 to 2023-06-30',
            educationStatus: 'JUNIOR HIGH',
          },
        ],
      },
      workExperience: [],
    };

    // Trigger CRM_TRIGGER_FILL_FORM directly
    (mockWindow.postMessage as (d: unknown) => void)({
      type: 'CRM_TRIGGER_FILL_FORM',
      profileData: profilePayload,
    });

    // Wait for sequential Add button clicks + DOM mounts
    await new Promise((r) => setTimeout(r, 750));

    // Flat field outside sections filled
    expect(flatPhoneInput.value).toBe('+8801711000000');

    // Family section: 3 items -> started with 1 row, clicked Add exactly twice
    expect(familyAddClicks).toBe(2);
    expect(familyTbody.children.length).toBe(3);

    const famValues = familyTbody.children.map((tr) =>
      tr.querySelectorAll('select, input').map((c) => c.value)
    );
    expect(famValues[0]).toEqual([
      'Father',
      'MD SALIM KHAN',
      'ENGINEER',
      'APEX CORP',
      '+8801711000001 / father@example.com',
    ]);
    expect(famValues[1]).toEqual([
      'Mother',
      'FATEMA BEGUM',
      'TEACHER',
      'CITY HIGH SCHOOL',
      '+8801711000002 / mother@example.com',
    ]);
    expect(famValues[2]).toEqual([
      'Sister',
      'NUSRAT KHAN',
      'STUDENT',
      'DU',
      '+8801711000003 / sister@example.com',
    ]);

    // Education section: 2 items -> started with 1 row, clicked Add exactly once
    expect(eduAddClicks).toBe(1);
    expect(eduList.children.length).toBe(2);

    const eduValues = eduList.children.map((row) =>
      row.querySelectorAll('input').map((c) => c.value)
    );
    expect(eduValues[0]).toEqual(['2023-09-01', '2026-06-30', 'DHAKA COLLEGE', 'SCIENCE']);
    expect(eduValues[1]).toEqual(['2020-09-01', '2023-06-30', 'IDEAL SCHOOL', 'GENERAL']);

    // Optional empty Work Experience: never clicked Add and never injected data
    expect(workAddClicks).toBe(0);
    expect(workCompanyInput.value).toBe('');
    expect(workPosInput.value).toBe('');
  });

  it('fills flat select dropdowns, radio groups, and AI-mapped portal boxes on CRM_RUN_PAGE_AUTOFILL', async () => {
    const contentJs = await loadContentJsFromZip();
    const htmlEl = new MiniElement('html');
    const body = new MiniElement('body');
    htmlEl.appendChild(body);
    const form = new MiniElement('form');
    body.appendChild(form);

    // Native <select> for Gender
    const genderGrp = new MiniElement('div', { class: 'form-group' });
    const genderLbl = new MiniElement('label', { for: 'gender_sel' });
    genderLbl.textContent = 'Gender / 性别';
    const genderSel = new MiniElement('select', { id: 'gender_sel', name: 'gender' });
    for (const [val, txt] of [
      ['', 'Please select'],
      ['1', 'Male 男'],
      ['2', 'Female 女'],
    ]) {
      const o = new MiniElement('option', { value: val });
      o.textContent = txt;
      genderSel.appendChild(o);
    }
    genderGrp.appendChild(genderLbl);
    genderGrp.appendChild(genderSel);
    form.appendChild(genderGrp);

    // Radio group for Marital Status
    const maritalGrp = new MiniElement('div', { class: 'form-group' });
    const maritalLbl = new MiniElement('label');
    maritalLbl.textContent = 'Marital Status';
    const rSingle = new MiniElement('input', { type: 'radio', name: 'marital_status', value: 'Single', id: 'm_single' });
    const rSingleLbl = new MiniElement('label', { for: 'm_single' });
    rSingleLbl.textContent = 'Single 单身';
    const rMarried = new MiniElement('input', { type: 'radio', name: 'marital_status', value: 'Married', id: 'm_married' });
    const rMarriedLbl = new MiniElement('label', { for: 'm_married' });
    rMarriedLbl.textContent = 'Married 已婚';
    maritalGrp.appendChild(maritalLbl);
    maritalGrp.appendChild(rSingle);
    maritalGrp.appendChild(rSingleLbl);
    maritalGrp.appendChild(rMarried);
    maritalGrp.appendChild(rMarriedLbl);
    form.appendChild(maritalGrp);

    // Unfamiliar field title that triggers AI field mapping pass
    const customGrp = new MiniElement('div', { class: 'form-group' });
    const customLbl = new MiniElement('label', { for: 'emergency_guarantor' });
    customLbl.textContent = 'Sponsor During Study in China';
    const customInp = new MiniElement('input', { id: 'emergency_guarantor', name: 'sponsor_name', type: 'text' });
    customGrp.appendChild(customLbl);
    customGrp.appendChild(customInp);
    form.appendChild(customGrp);

    let onMsgHandler: ((msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown) | null = null;
    const aiRequests: Array<{ fields: Array<{ key: string; label: string }> }> = [];

    const mockDocument = {
      title: 'Chinese University Portal',
      documentElement: htmlEl,
      body,
      getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
      querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
      querySelector: (sel: string) => htmlEl.querySelector(sel),
      createElement: (tag: string) => new MiniElement(tag),
    };
    const mockWindow: Record<string, unknown> = {
      top: null,
      self: null,
      location: { origin: 'https://portal.guet.edu.cn', href: 'https://portal.guet.edu.cn/apply', hash: '' },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      addEventListener: () => {},
      postMessage: () => {},
    };
    mockWindow.top = mockWindow;
    mockWindow.self = mockWindow;

    const sandbox: Record<string, unknown> = {
      window: mockWindow,
      document: mockDocument,
      CSS: { escape: (s: string) => s },
      URLSearchParams,
      Event: class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      },
      KeyboardEvent: class {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      },
      HTMLInputElement: function HTMLInputElement() {},
      HTMLTextAreaElement: function HTMLTextAreaElement() {},
      HTMLSelectElement: function HTMLSelectElement() {},
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      chrome: {
        runtime: {
          onMessage: {
            addListener: (fn: typeof onMsgHandler) => {
              onMsgHandler = fn;
            },
          },
          sendMessage: (msg: { type?: string; fields?: Array<{ key: string; label: string }> }, cb?: (r: unknown) => void) => {
            if (msg.type === 'CRM_AI_MAP_FIELDS' && cb) {
              aiRequests.push({ fields: msg.fields || [] });
              const sponsorField = (msg.fields || []).find((f) => f.label.includes('Sponsor'));
              cb({
                ok: true,
                mappings: sponsorField ? [{ key: sponsorField.key, value: 'MD SALIM KHAN' }] : [],
              });
            }
          },
          lastError: null,
        },
        storage: {
          local: {
            get: (_k: unknown, cb: (r: Record<string, unknown>) => void) => cb({}),
            set: (_v: unknown, cb?: () => void) => cb && cb(),
          },
        },
      },
    };

    vm.createContext(sandbox);
    vm.runInContext(contentJs, sandbox);

    expect(onMsgHandler).not.toBeNull();
    const result = await new Promise<{ ok: boolean; filledBoxes: number }>((resolve) => {
      onMsgHandler!(
        {
          type: 'CRM_RUN_PAGE_AUTOFILL',
          studentId: 7,
          apiOrigin: 'https://crm.example.com',
          token: 'ext_test',
          profileData: {
            passport: { gender: 'MALE', maritalStatus: 'SINGLE' },
            parents: { father: { name: 'MD SALIM KHAN' } },
          },
        },
        {},
        (resp) => resolve(resp as { ok: boolean; filledBoxes: number })
      );
    });

    expect(result.ok).toBe(true);
    expect(result.filledBoxes).toBe(3);
    expect(genderSel.value).toBe('1');
    expect((rSingle as unknown as { checked?: boolean }).checked).toBe(true);
    expect(customInp.value).toBe('MD SALIM KHAN');
    expect(aiRequests.length).toBe(1);
    expect(aiRequests[0].fields.some((f) => f.label.includes('Sponsor'))).toBe(true);

    // Verify CRM_TAB_PROXY_FETCH ignores mismatched origins cleanly
    const mismatchRet = onMsgHandler!(
      { type: 'CRM_TAB_PROXY_FETCH', apiOrigin: 'https://other-origin.example.com', path: '/api/extension/students' },
      {},
      () => {}
    );
    expect(mismatchRet).toBeUndefined();

    // Verify CRM_TAB_PROXY_FETCH proxies same-origin fetch when origin matches
    sandbox.fetch = async (url: string) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ students: [{ id: 1, fullName: 'Test Student', fetchedUrl: url }] }),
    });
    const proxyRes = await new Promise<{ handled: boolean; ok: boolean; data: { students: Array<{ fullName: string }> } }>((resolve) => {
      onMsgHandler!(
        {
          type: 'CRM_TAB_PROXY_FETCH',
          apiOrigin: 'https://portal.guet.edu.cn',
          path: '/api/extension/students',
          method: 'GET',
        },
        {},
        (resp) => resolve(resp as { handled: boolean; ok: boolean; data: { students: Array<{ fullName: string }> } })
      );
    });
    expect(proxyRes.handled).toBe(true);
    expect(proxyRes.ok).toBe(true);
    expect(proxyRes.data.students[0].fullName).toBe('Test Student');
  });

  it('derives email-based student portal passwords, native languages, and reuses learned portal templates across students', () => {
    expect(derivePortalAccountPassword('sultan543@edugmails.com', 'BK5773543')).toBe('Sultan543@123');
    expect(deriveNativeLanguage('Pakistan').primary).toBe('Urdu');
    expect(deriveNativeLanguage('Bangladesh').primary).toBe('Bengali');

    const pageUrl = 'https://beihang.cucas.cn/apply/personal-info/1029';
    const fields = [
      {
        key: 'f_1',
        label: 'Employer or Institution Affiliated',
        nameAttr: 'work_unit',
        idAttr: 'work_unit',
        sectionHeading: 'Basic Information',
        tagName: 'INPUT',
        inputType: 'text',
        placeholder: '',
      },
      {
        key: 'f_2',
        label: 'Passport Type',
        nameAttr: 'passport_type',
        idAttr: 'passport_type',
        sectionHeading: 'Basic Information',
        tagName: 'SELECT',
        inputType: 'select-one',
        options: ['Please select', 'Ordinary Passport', 'Diplomatic Passport'],
      },
    ];

    saveLearnedPortalMappings({
      pageUrl,
      pageIntent: 'APPLICATION_FORM_PAGE',
      fields,
      mappings: [
        {
          key: 'f_1',
          value: 'LAHORE GRAMMAR SCHOOL',
          profilePath: 'employerOrInstitution',
          confidence: 0.96,
        },
        {
          key: 'f_2',
          value: 'Ordinary Passport',
          profilePath: 'passport.passportType',
          confidence: 0.99,
        },
      ],
    });

    const cachedHit = resolveFromPortalTemplateCache({
      pageUrl: 'https://beihang.cucas.cn/apply/personal-info/2099',
      pageIntent: 'APPLICATION_FORM_PAGE',
      fields,
      profile: {
        passport: { passportType: 'Ordinary Passport' },
        employerOrInstitution: 'DHAKA COLLEGE',
      },
    });

    expect(cachedHit.remainingFields).toHaveLength(0);
    expect(cachedHit.matched).toEqual([
      expect.objectContaining({ key: 'f_1', value: 'DHAKA COLLEGE', fromCache: true }),
      expect.objectContaining({ key: 'f_2', value: 'Ordinary Passport', fromCache: true }),
    ]);
  });

  it('handles Beihang Add Students, Student List Search, and Personal Info without leaking login credentials or Chinese Name', async () => {
    const contentJs = await loadContentJsFromZip();

    function buildSandbox(doc: unknown, locHref: string) {
      let msgHandler: ((msg: unknown, s: unknown, cb: (r: unknown) => void) => unknown) | null = null;
      const win: Record<string, unknown> = {
        top: null as unknown,
        self: null as unknown,
        location: { origin: 'https://beihang.cucas.cn', href: locHref, hash: '' },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
        addEventListener: () => {},
        postMessage: () => {},
      };
      win.top = win;
      win.self = win;
      const sandbox: Record<string, unknown> = {
        window: win,
        document: doc,
        CSS: { escape: (s: string) => s },
        URLSearchParams,
        Event: class {
          type: string;
          constructor(type: string) {
            this.type = type;
          }
        },
        KeyboardEvent: class {
          type: string;
          constructor(type: string) {
            this.type = type;
          }
        },
        HTMLInputElement: function HTMLInputElement() {},
        HTMLTextAreaElement: function HTMLTextAreaElement() {},
        HTMLSelectElement: function HTMLSelectElement() {},
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        chrome: {
          runtime: {
            onMessage: { addListener: (fn: typeof msgHandler) => { msgHandler = fn; } },
            sendMessage: (_m: unknown, cb?: (r: unknown) => void) => cb && cb({ ok: true, mappings: [] }),
            lastError: null,
          },
          storage: {
            local: {
              get: (_k: unknown, cb: (r: Record<string, unknown>) => void) => cb({}),
              set: (_v: unknown, cb?: () => void) => cb && cb(),
            },
          },
        },
      };
      vm.createContext(sandbox);
      vm.runInContext(contentJs, sandbox);
      return () => msgHandler!;
    }

    const sampleProfile = {
      passport: {
        surname: 'SULTAN',
        givenName: 'NAJWA ATIF',
        fullName: 'SULTAN NAJWA ATIF',
        passportNumber: 'BK5773543',
        passportType: 'Ordinary Passport',
        expiryDate: '2029-05-18',
        gender: 'FEMALE',
        nationality: 'PAKISTANI',
        country: 'PAKISTAN',
        nativeLanguage: 'Urdu',
        currentOccupation: 'STUDENT',
      },
      contact: {
        email: 'sultan543@edugmails.com',
        generatedPortalPassword: 'Sultan543@123',
      },
      education: {
        institutionName: 'BEACONHOUSE SCHOOL SYSTEM',
        highestDegree: 'SENIOR HIGH',
        seniorHigh: {
          schoolName: 'BEACONHOUSE SCHOOL SYSTEM',
          startDate: '2022-09-01',
          endDate: '2025-06-30',
          educationStatus: 'SENIOR HIGH',
        },
      },
      employerOrInstitution: 'BEACONHOUSE SCHOOL SYSTEM',
      referee: { name: 'MALISHAEDU' },
    };
    const appData = {
      studentId: 9,
      universityName: 'Beihang University',
      credentials: { username: 'MalishaEdu', password: 'MalishaEdu123@3' },
    };

    // 1. Add Students page
    {
      const htmlEl = new MiniElement('html');
      const body = new MiniElement('body');
      htmlEl.appendChild(body);
      const h1 = new MiniElement('h1');
      h1.textContent = 'Add students';
      body.appendChild(h1);
      const tbl = new MiniElement('table');
      body.appendChild(tbl);

      const addRow = (lbl: string, inputAttrs: Record<string, string>, isSelect = false) => {
        const tr = new MiniElement('tr');
        const tdL = new MiniElement('td');
        tdL.textContent = lbl;
        const tdV = new MiniElement('td');
        const ctrl = new MiniElement(isSelect ? 'select' : 'input', inputAttrs);
        if (isSelect) {
          for (const [v, t] of [['', 'Please select'], ['PK', 'Pakistan'], ['BD', 'Bangladesh']]) {
            const o = new MiniElement('option', { value: v });
            o.textContent = t;
            ctrl.appendChild(o);
          }
        }
        tdV.appendChild(ctrl);
        tr.appendChild(tdL);
        tr.appendChild(tdV);
        tbl.appendChild(tr);
        return ctrl;
      };

      const inpSur = addRow('* surname:', { type: 'text', name: 'surname' });
      const inpName = addRow('* name:', { type: 'text', name: 'name' });
      const inpEmail = addRow('* Account (email):', { type: 'text', name: 'email' });
      const inpPass = addRow('* password:', { type: 'password', name: 'password' });
      const selCountry = addRow('Country of Citizenship', { name: 'country' }, true);
      const inpPassNo = addRow('Passport number:', { type: 'text', name: 'passport_no' });

      const doc = {
        title: 'Add students - Beihang',
        documentElement: htmlEl,
        body,
        getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
        querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
        querySelector: (sel: string) => htmlEl.querySelector(sel),
        createElement: (tag: string) => new MiniElement(tag),
      };
      const getHandler = buildSandbox(doc, 'https://beihang.cucas.cn/manage/student/add');
      await new Promise((r) =>
        getHandler()(
          { type: 'CRM_RUN_PAGE_AUTOFILL', profileData: sampleProfile, appData },
          {},
          r
        )
      );

      expect(inpSur.value).toBe('SULTAN');
      expect(inpName.value).toBe('NAJWA ATIF');
      expect(inpEmail.value).toBe('sultan543@edugmails.com');
      expect(inpPass.value).toBe('Sultan543@123');
      expect(selCountry.value).toBe('PK');
      expect(inpPassNo.value).toBe('BK5773543');
      expect(htmlEl.querySelector('#crm-autofill-start-btn')).not.toBeNull();
      expect(htmlEl.querySelector('#crm-autofill-stop-btn')).not.toBeNull();
    }

    // 2. Student List Search page
    {
      const htmlEl = new MiniElement('html');
      const body = new MiniElement('body');
      htmlEl.appendChild(body);
      const h1 = new MiniElement('h1');
      h1.textContent = 'Student list';
      body.appendChild(h1);
      const searchLbl = new MiniElement('label', { for: 'list_search' });
      searchLbl.textContent = 'search:';
      const searchInp = new MiniElement('input', { id: 'list_search', type: 'text', name: 'search' });
      body.appendChild(searchLbl);
      body.appendChild(searchInp);
      const tbl = new MiniElement('table');
      const tr = new MiniElement('tr');
      const th = new MiniElement('th');
      th.textContent = 'Passport number';
      tr.appendChild(th);
      tbl.appendChild(tr);
      body.appendChild(tbl);

      const doc = {
        title: 'Student list - Beihang',
        documentElement: htmlEl,
        body,
        getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
        querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
        querySelector: (sel: string) => htmlEl.querySelector(sel),
        createElement: (tag: string) => new MiniElement(tag),
      };
      const getHandler = buildSandbox(doc, 'https://beihang.cucas.cn/manage/student/list');
      await new Promise((r) =>
        getHandler()(
          { type: 'CRM_RUN_PAGE_AUTOFILL', profileData: sampleProfile, appData },
          {},
          r
        )
      );
      expect(searchInp.value).toBe('BK5773543');
    }

    // 3. Personal Information page (even with stale agency leaks or today's default date)
    {
      const htmlEl = new MiniElement('html');
      const body = new MiniElement('body');
      htmlEl.appendChild(body);
      const h2 = new MiniElement('h2');
      h2.textContent = 'Personal Information';
      body.appendChild(h2);
      const tbl = new MiniElement('table');
      body.appendChild(tbl);

      const todayStr = new Date().toISOString().slice(0, 10);
      const makeField = (lbl: string, tag: 'input' | 'select', attrs: Record<string, string>, opts?: Array<[string, string]>) => {
        const tr = new MiniElement('tr');
        const th = new MiniElement('th');
        th.textContent = lbl;
        const td = new MiniElement('td');
        const el = new MiniElement(tag, attrs);
        if (opts) {
          for (const [v, t] of opts) {
            const o = new MiniElement('option', { value: v });
            o.textContent = t;
            el.appendChild(o);
          }
        }
        td.appendChild(el);
        tr.appendChild(th);
        tr.appendChild(td);
        tbl.appendChild(tr);
        return el;
      };

      const fFamily = makeField('*Family Name', 'input', { type: 'text', name: 'family_name' });
      fFamily.value = 'MALISHAEDU'; // stale leak should be overwritten
      const fPassNo = makeField('*Passport Number', 'input', { type: 'text', name: 'passport_no' });
      fPassNo.value = 'MalishaEdu123@3'; // stale leak should be overwritten
      const fExp = makeField('*Passport Expiration Date', 'input', { type: 'text', name: 'passport_exp' });
      fExp.value = todayStr; // portal default today date should be overwritten
      const fPassType = makeField('*Passport Type', 'select', { name: 'passport_type' }, [
        ['', '...Please select...'],
        ['1', 'Ordinary Passport'],
      ]);
      const fChinese = makeField('Chinese Name', 'input', { type: 'text', name: 'chinese_name' });
      const fLang = makeField('*Native Language', 'select', { name: 'native_lang' }, [
        ['', '...Please select...'],
        ['ur', 'Urdu'],
        ['en', 'English'],
      ]);
      const fEduLvl = makeField('*Highest Level of Education', 'select', { name: 'highest_edu' }, [
        ['', '...Please select...'],
        ['sh', 'Senior High School'],
      ]);
      const fOcc = makeField('*Occupation', 'select', { name: 'occupation' }, [
        ['', '...Please select...'],
        ['stu', 'Student'],
      ]);
      const fSchool = makeField('*School of Graduation', 'input', { type: 'text', placeholder: 'School of Graduation' });
      const fEmployer = makeField('*Employer or Institution Affiliated', 'input', { type: 'text', placeholder: 'Employer or Institution Affiliated' });

      // Dual From/To school duration in a single <td>
      const trDur = new MiniElement('tr');
      const thDur = new MiniElement('th');
      thDur.textContent = 'The school time of your highest degree obtained';
      const tdDur = new MiniElement('td');
      const fFrom = new MiniElement('input', { type: 'text', placeholder: 'From' });
      const fTo = new MiniElement('input', { type: 'text', placeholder: 'To' });
      tdDur.appendChild(fFrom);
      tdDur.appendChild(fTo);
      trDur.appendChild(thDur);
      trDur.appendChild(tdDur);
      tbl.appendChild(trDur);

      const doc = {
        title: 'Personal Information - Beihang',
        documentElement: htmlEl,
        body,
        getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
        querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
        querySelector: (sel: string) => htmlEl.querySelector(sel),
        createElement: (tag: string) => new MiniElement(tag),
      };
      const getHandler = buildSandbox(doc, 'https://beihang.cucas.cn/apply/personal');
      await new Promise((r) =>
        getHandler()(
          { type: 'CRM_RUN_PAGE_AUTOFILL', profileData: sampleProfile, appData },
          {},
          r
        )
      );

      expect(fFamily.value).toBe('SULTAN');
      expect(fPassNo.value).toBe('BK5773543');
      expect(fExp.value).toBe('2029-05-18');
      expect(fPassType.value).toBe('1');
      expect(fChinese.value).toBe('');
      expect(fLang.value).toBe('ur');
      expect(fEduLvl.value).toBe('sh');
      expect(fOcc.value).toBe('stu');
      expect(fSchool.value).toBe('BEACONHOUSE SCHOOL SYSTEM');
      expect(fEmployer.value).toBe('BEACONHOUSE SCHOOL SYSTEM');
      expect(fFrom.value).toBe('2022-09-01');
      expect(fTo.value).toBe('2025-06-30');
    }
  });
});
