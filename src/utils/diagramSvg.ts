import { ChartSpec, DiagramKind } from '../types/paper';

export interface RenderedSvgAsset {
  svg: string;
  width: number;
  height: number;
}

export function buildDiagramSvg(kind: DiagramKind, accent = '#881337'): RenderedSvgAsset {
  const accentSoft =
    accent === '#881337'
      ? '#FFF1F2'
      : accent === '#166534'
      ? '#ECFDF5'
      : '#F1F5F9';
  const accentMid =
    accent === '#881337'
      ? '#FECDD3'
      : accent === '#166534'
      ? '#A7F3D0'
      : '#CBD5E1';
  const ink = '#0F172A';
  const muted = '#475569';
  const slateBg = '#F8FAFC';
  const border = '#CBD5E1';

  if (kind === 'exclusion-gap') {
    const width = 760;
    const height = 344;
    const rows = [
      {
        dim: '1. Physical Proximity',
        bank: '12+ km bus travel to district bank branch; half-day wage lost',
        mfs: '5-minute walk to village CICO grocery or pharmacy kiosk',
      },
      {
        dim: '2. Entry Paperwork',
        bank: 'Land deeds, utility bills, guarantor & formal salary slip',
        mfs: 'Instant BFIU e-KYC with National ID (NID) + feature phone SIM',
      },
      {
        dim: '3. Cost & Minimums',
        bank: 'BDT 500–1,000 minimum balance; intimidating marble lobbies',
        mfs: 'BDT 0 minimum balance; works on basic BDT 1,200 keypad phones',
      },
      {
        dim: '4. Timing & Emergencies',
        bank: 'Closed after 4 PM, weekends & during monsoon road closures',
        mfs: '24/7 digital remittance & flood G2P alerts within seconds',
      },
    ];

    const rowSvg = rows
      .map((r, i) => {
        const y = 48 + i * 66;
        return `
        <rect x="20" y="${y}" width="150" height="54" rx="4" fill="${slateBg}" stroke="${border}" stroke-width="1.1"/>
        <text x="95" y="${y + 31}" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${r.dim}</text>

        <rect x="182" y="${y}" width="268" height="54" rx="4" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.1"/>
        <text x="194" y="${y + 23}" fill="#991B1B" font-family="Arial, sans-serif" font-size="10.2" font-weight="bold">Formal Bank Barrier:</text>
        <text x="194" y="${y + 40}" fill="#7F1D1D" font-family="Arial, sans-serif" font-size="9.6">${r.bank}</text>

        <line x1="454" y1="${y + 27}" x2="478" y2="${y + 27}" stroke="${accent}" stroke-width="2"/>
        <polygon points="476,${y + 22} 486,${y + 27} 476,${y + 32}" fill="${accent}"/>

        <rect x="490" y="${y}" width="250" height="54" rx="4" fill="${accentSoft}" stroke="${accentMid}" stroke-width="1.2"/>
        <text x="502" y="${y + 23}" fill="${accent}" font-family="Arial, sans-serif" font-size="10.2" font-weight="bold">MFS Practical Solution:</text>
        <text x="502" y="${y + 40}" fill="${ink}" font-family="Arial, sans-serif" font-size="9.6">${r.mfs}</text>
        `;
      })
      .join('');

    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>
  <text x="95" y="28" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">ACCESS DIMENSION</text>
  <text x="316" y="28" text-anchor="middle" fill="#991B1B" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">TRADITIONAL BANKING EXCLUSION</text>
  <text x="615" y="28" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">HOW MFS BRIDGES THE GAP</text>
  ${rowSvg}
  <rect x="20" y="314" width="720" height="22" rx="3" fill="${slateBg}"/>
  <text x="380" y="329" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="9.8" font-style="italic">Practical takeaway: MFS lowers entry friction dramatically, shifting the inclusion challenge from access to active, affordable usage.</text>
</svg>`;
    return { svg, width, height };
  }

  if (kind === 'theoretical-model') {
    const width = 760;
    const height = 340;
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>
  <!-- Stage 1: TAM -->
  <rect x="20" y="34" width="206" height="240" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.4"/>
  <rect x="20" y="34" width="206" height="36" rx="6" fill="${accent}"/>
  <text x="123" y="57" text-anchor="middle" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">1. TECHNOLOGY ACCEPTANCE</text>
  <text x="123" y="90" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10.5" font-style="italic">(Davis, 1989 — TAM)</text>
  <rect x="34" y="106" width="178" height="66" rx="4" fill="#FFFFFF" stroke="${border}"/>
  <text x="123" y="127" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Perceived Usefulness (PU)</text>
  <text x="123" y="145" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Instant 30-sec remittance vs.</text>
  <text x="123" y="159" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">days of bus travel &amp; lost wages</text>
  <rect x="34" y="186" width="178" height="72" rx="4" fill="#FFFFFF" stroke="${border}"/>
  <text x="123" y="207" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Perceived Ease of Use</text>
  <text x="123" y="225" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">USSD (*247# / *167#) works on</text>
  <text x="123" y="239" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">basic feature phones without</text>
  <text x="123" y="252" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">internet data</text>

  <!-- Arrow 1 -->
  <line x1="230" y1="154" x2="264" y2="154" stroke="${accent}" stroke-width="2.2"/>
  <polygon points="262,148 274,154 262,160" fill="${accent}"/>

  <!-- Stage 2: Diffusion -->
  <rect x="277" y="34" width="206" height="240" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.4"/>
  <rect x="277" y="34" width="206" height="36" rx="6" fill="${accent}"/>
  <text x="380" y="57" text-anchor="middle" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">2. SOCIAL DIFFUSION</text>
  <text x="380" y="90" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10.5" font-style="italic">(Rogers, 2003 — Diffusion)</text>
  <rect x="291" y="106" width="178" height="70" rx="4" fill="#FFFFFF" stroke="${border}"/>
  <text x="380" y="127" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Village Observability</text>
  <text x="380" y="145" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Seeing neighbors collect G2P</text>
  <text x="380" y="159" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">stipends at local bazaar shops</text>
  <rect x="291" y="188" width="178" height="70" rx="4" fill="#FFFFFF" stroke="${border}"/>
  <text x="380" y="209" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Agent Trust Mediation</text>
  <text x="380" y="227" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Human CICO agents bridge</text>
  <text x="380" y="241" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">initial literacy &amp; fear hurdles</text>

  <!-- Arrow 2 -->
  <line x1="487" y1="154" x2="521" y2="154" stroke="${accent}" stroke-width="2.2"/>
  <polygon points="519,148 531,154 519,160" fill="${accent}"/>

  <!-- Stage 3: Capability -->
  <rect x="534" y="34" width="206" height="240" rx="6" fill="${accentSoft}" stroke="${accent}" stroke-width="1.6"/>
  <rect x="534" y="34" width="206" height="36" rx="6" fill="${accent}"/>
  <text x="637" y="57" text-anchor="middle" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">3. HUMAN CAPABILITY</text>
  <text x="637" y="90" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="10.5" font-style="italic">(Sen, 1999 — Capabilities)</text>
  <rect x="548" y="106" width="178" height="44" rx="4" fill="#FFFFFF" stroke="${accentMid}"/>
  <text x="637" y="125" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Safe Value Storage</text>
  <text x="637" y="140" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Protects farm &amp; wage savings</text>
  <rect x="548" y="158" width="178" height="44" rx="4" fill="#FFFFFF" stroke="${accentMid}"/>
  <text x="637" y="177" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Shock Resilience</text>
  <text x="637" y="192" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Rapid kin &amp; G2P crisis support</text>
  <rect x="548" y="210" width="178" height="48" rx="4" fill="#FFFFFF" stroke="${accentMid}"/>
  <text x="637" y="229" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Personal Financial Agency</text>
  <text x="637" y="244" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Women's privacy &amp; autonomy</text>

  <!-- Bottom Outcome Bar -->
  <rect x="20" y="290" width="720" height="34" rx="4" fill="${slateBg}" stroke="${border}"/>
  <text x="380" y="311" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Outcome: Shift from Nominal SIM Wallet Ownership  →  Substantive Financial Inclusion</text>
</svg>`;
    return { svg, width, height };
  }

  if (kind === 'mfs-ecosystem') {
    const width = 760;
    const height = 350;
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>

  <!-- Column 1: Originators -->
  <text x="108" y="24" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">INBOUND FUND SOURCES</text>
  <rect x="20" y="38" width="176" height="62" rx="5" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <text x="108" y="61" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Urban Migrant Workers</text>
  <text x="108" y="79" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Cash-in at city agent corners</text>
  <text x="108" y="92" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">(P2P domestic remittances)</text>

  <rect x="20" y="114" width="176" height="62" rx="5" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <text x="108" y="137" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">RMG &amp; Factory Payrolls</text>
  <text x="108" y="155" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Direct monthly salary transfers</text>
  <text x="108" y="168" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">to worker wallets</text>

  <rect x="20" y="190" width="176" height="62" rx="5" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <text x="108" y="213" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Government G2P Programs</text>
  <text x="108" y="231" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Old-age, widow &amp; disaster</text>
  <text x="108" y="244" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">social safety-net allowances</text>

  <!-- Arrows Col 1 -> Col 2 -->
  <line x1="198" y1="69" x2="245" y2="128" stroke="${accent}" stroke-width="1.8"/>
  <line x1="198" y1="145" x2="245" y2="145" stroke="${accent}" stroke-width="1.8"/>
  <line x1="198" y1="221" x2="245" y2="164" stroke="${accent}" stroke-width="1.8"/>
  <polygon points="243,140 255,145 243,150" fill="${accent}"/>

  <!-- Column 2: Regulated Core -->
  <text x="378" y="24" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">REGULATED BANK-LED CORE</text>
  <rect x="258" y="42" width="240" height="210" rx="6" fill="${accentSoft}" stroke="${accent}" stroke-width="1.6"/>
  <text x="378" y="66" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="12" font-weight="bold">Bangladesh Bank Oversight</text>
  <text x="378" y="82" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">100% Trust-cum-Settlement Backing</text>

  <rect x="274" y="96" width="208" height="62" rx="4" fill="#FFFFFF" stroke="${accentMid}"/>
  <text x="378" y="116" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">14 Licensed MFS Platforms</text>
  <text x="378" y="133" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="9.8">bKash, ROCKET, Nagad, Upay, tap,</text>
  <text x="378" y="147" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="9.8">Sonali e-Wallet, mCash, MYCash, etc.</text>

  <rect x="274" y="170" width="208" height="66" rx="4" fill="#FFFFFF" stroke="${accentMid}"/>
  <text x="378" y="190" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Access &amp; Interoperability Rails</text>
  <text x="378" y="207" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="9.8">USSD Feature Phone + Smartphone Apps</text>
  <text x="378" y="221" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="9.8">BFIU e-KYC (NID) + Binimoy (IDTP)</text>

  <!-- Arrows Col 2 -> Col 3 -->
  <line x1="500" y1="115" x2="548" y2="85" stroke="${accent}" stroke-width="1.8"/>
  <polygon points="545,80 558,79 551,90" fill="${accent}"/>
  <line x1="500" y1="168" x2="548" y2="195" stroke="${accent}" stroke-width="1.8"/>
  <polygon points="551,190 558,200 545,200" fill="${accent}"/>

  <!-- Column 3: Last Mile -->
  <text x="650" y="24" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">LAST-MILE VILLAGE ACCESS</text>
  <rect x="560" y="42" width="180" height="94" rx="5" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <text x="650" y="66" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">1.84M+ Human CICO Agents</text>
  <text x="650" y="84" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">Village grocers, pharmacies &amp;</text>
  <text x="650" y="98" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">bazaar kiosks convert digital</text>
  <text x="650" y="112" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">balance ↔ physical BDT cash</text>

  <rect x="560" y="156" width="180" height="96" rx="5" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <text x="650" y="179" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">Marginalized Households</text>
  <text x="650" y="197" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">• Cash withdrawal for groceries</text>
  <text x="650" y="211" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">• Utility bills &amp; school fees (P2M)</text>
  <text x="650" y="225" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">• Precautionary wallet savings</text>
  <text x="650" y="239" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">• Micro-loan &amp; MFI repayments</text>

  <!-- Bottom Note -->
  <rect x="20" y="274" width="720" height="56" rx="4" fill="#FFFBEB" stroke="#D97706" stroke-width="1"/>
  <text x="380" y="297" text-anchor="middle" fill="#92400E" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Critical Bottleneck ("Mailbox Effect"):</text>
  <text x="380" y="316" text-anchor="middle" fill="#78350F" font-family="Arial, sans-serif" font-size="10.2">Where rural bazaars lack digital QR merchant acceptance, recipients cash out 100% immediately—incurring 1.40%–1.85% withdrawal fees.</text>
</svg>`;
    return { svg, width, height };
  }

  if (kind === 'marginalized-pathways') {
    const width = 760;
    const height = 340;
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>

  <!-- Card 1 -->
  <rect x="20" y="20" width="350" height="142" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <rect x="20" y="20" width="350" height="32" rx="6" fill="${accent}"/>
  <text x="36" y="41" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">A. Rural Smallholder Farmers</text>
  <text x="36" y="72" fill="${ink}" font-family="Arial, sans-serif" font-size="10.8" font-weight="bold">Mechanism: Digital Vault + Timely Kin Remittance</text>
  <text x="36" y="92" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Protects post-harvest cash from theft &amp; social pressure</text>
  <text x="36" y="109" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Finances seed, urea &amp; irrigation before planting</text>
  <text x="36" y="132" fill="${accent}" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">Outcome: Lower dependence on high-cost informal dadon debt</text>

  <!-- Card 2 -->
  <rect x="390" y="20" width="350" height="142" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <rect x="390" y="20" width="350" height="32" rx="6" fill="${accent}"/>
  <text x="406" y="41" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">B. Low-Income &amp; RMG Women</text>
  <text x="406" y="72" fill="${ink}" font-family="Arial, sans-serif" font-size="10.8" font-weight="bold">Mechanism: Direct Digital Payroll &amp; Female Stipends</text>
  <text x="406" y="92" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Wages enter personal e-KYC wallet instead of cash envelopes</text>
  <text x="406" y="109" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Reduces travel &amp; crowding barriers at formal bank branches</text>
  <text x="406" y="132" fill="${accent}" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">Outcome: Stronger household bargaining power (if PIN stays private)</text>

  <!-- Card 3 -->
  <rect x="20" y="180" width="350" height="142" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <rect x="20" y="180" width="350" height="32" rx="6" fill="${accent}"/>
  <text x="36" y="201" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">C. Urban Informal Workers &amp; Migrants</text>
  <text x="36" y="232" fill="${ink}" font-family="Arial, sans-serif" font-size="10.8" font-weight="bold">Mechanism: 24/7 Low-Friction City-to-Village Corridor</text>
  <text x="36" y="252" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Rickshaw pullers &amp; day laborers remit without missing workdays</text>
  <text x="36" y="269" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Requires only NID + SIM—no formal salary slip needed</text>
  <text x="36" y="292" fill="${accent}" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">Outcome: +26% higher remittance flow &amp; reduced seasonal hunger</text>

  <!-- Card 4 -->
  <rect x="390" y="180" width="350" height="142" rx="6" fill="${slateBg}" stroke="${border}" stroke-width="1.3"/>
  <rect x="390" y="180" width="350" height="32" rx="6" fill="${accent}"/>
  <text x="406" y="201" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="12" font-weight="bold">D. Climate-Vulnerable &amp; G2P Households</text>
  <text x="406" y="232" fill="${ink}" font-family="Arial, sans-serif" font-size="10.8" font-weight="bold">Mechanism: Direct Safety-Net &amp; Emergency Transfers</text>
  <text x="406" y="252" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Delivers flood &amp; widow stipends in days rather than months</text>
  <text x="406" y="269" fill="${muted}" font-family="Arial, sans-serif" font-size="10.2">• Automated SMS confirms exact BDT amount, cutting leakage</text>
  <text x="406" y="292" fill="${accent}" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">Outcome: Faster consumption recovery after floods &amp; cyclones</text>
</svg>`;
    return { svg, width, height };
  }

  if (kind === 'fraud-lifecycle') {
    const width = 760;
    const height = 310;
    const steps = [
      {
        num: 'STEP 01',
        title: 'Spoofed Call / Fake SMS',
        line1: 'Scammer poses as MFS',
        line2: 'helpline or school officer',
        line3: 'claiming stipend error.',
        bg: '#FEF2F2',
        stroke: '#FCA5A5',
        head: '#991B1B',
      },
      {
        num: 'STEP 02',
        title: 'Panic & OTP Extraction',
        line1: 'Victim is pressured to',
        line2: 'read back 4–6 digit OTP',
        line3: 'or dial disguised USSD.',
        bg: '#FFF7ED',
        stroke: '#FDBA74',
        head: '#9A3412',
      },
      {
        num: 'STEP 03',
        title: 'Instant Wallet Drain',
        line1: 'Savings routed within',
        line2: 'seconds to mule wallets',
        line3: '& cashed out at kiosks.',
        bg: '#FEF2F2',
        stroke: '#FCA5A5',
        head: '#991B1B',
      },
      {
        num: 'STEP 04',
        title: 'Village Trust Collapse',
        line1: 'Provider disclaims loss;',
        line2: 'neighbors abandon digital',
        line3: 'saving for physical cash.',
        bg: slateBg,
        stroke: border,
        head: ink,
      },
    ];

    const cardsXml = steps
      .map((s, idx) => {
        const x = 20 + idx * 184;
        const arrow =
          idx < steps.length - 1
            ? `<line x1="${x + 168}" y1="126" x2="${x + 178}" y2="126" stroke="${accent}" stroke-width="2"/>
               <polygon points="${x + 176},121 ${x + 184},126 ${x + 176},131" fill="${accent}"/>`
            : '';
        return `
        <rect x="${x}" y="38" width="166" height="176" rx="5" fill="${s.bg}" stroke="${s.stroke}" stroke-width="1.3"/>
        <rect x="${x}" y="38" width="166" height="28" rx="5" fill="${s.head}"/>
        <text x="${x + 83}" y="56" text-anchor="middle" fill="#FFFFFF" font-family="Arial, sans-serif" font-size="10.5" font-weight="bold">${s.num}</text>
        <text x="${x + 83}" y="88" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${s.title}</text>
        <text x="${x + 83}" y="114" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">${s.line1}</text>
        <text x="${x + 83}" y="131" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">${s.line2}</text>
        <text x="${x + 83}" y="148" text-anchor="middle" fill="${muted}" font-family="Arial, sans-serif" font-size="10">${s.line3}</text>
        ${arrow}
        `;
      })
      .join('');

    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>
  <text x="380" y="24" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">SOCIAL-ENGINEERING FRAUD CHAIN IN RURAL &amp; LOW-INCOME COMMUNITIES</text>
  ${cardsXml}
  <rect x="20" y="232" width="720" height="60" rx="5" fill="${accentSoft}" stroke="${accentMid}" stroke-width="1.2"/>
  <text x="380" y="255" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">Practical Consumer Safeguards Required:</text>
  <text x="380" y="275" text-anchor="middle" fill="${ink}" font-family="Arial, sans-serif" font-size="10">1. Plain-Bangla voice warnings before OTP entry  ·  2. 15-minute disputed-transfer freeze  ·  3. Shared provider liability for spoofed IDs</text>
</svg>`;
    return { svg, width, height };
  }

  // barriers-to-policy
  const width = 760;
  const height = 360;
  const pairs = [
    {
      bTitle: '1. Digital Literacy & USSD Timeouts',
      bSub: 'English prompts cause anxiety & PIN sharing with agents',
      pTitle: 'Vernacular IVR & Visual Name Preview',
      pSub: 'Bangla audio menus + recipient name check before PIN',
    },
    {
      bTitle: '2. Gendered Phone & Agent Barriers',
      bSub: 'Shared family phones & male-dominated bazaar kiosks',
      pTitle: 'Female Agent Network & Private Kiosks',
      pSub: 'Targeted female CICO hiring near clinics & RMG zones',
    },
    {
      bTitle: '3. Regressive Cash-Out Fees (1.4%–1.85%)',
      bSub: 'High-frequency micro-withdrawals tax poorest earners',
      pTitle: 'Tiered Micro-Fee Relief & Interoperability',
      pSub: 'Fee-free monthly subsistence cap + open Binimoy rails',
    },
    {
      bTitle: '4. Social-Engineering & OTP Fraud',
      bSub: 'Fake helpline scams drain savings & destroy village trust',
      pTitle: 'Shared Liability & Rapid Clawback Rules',
      pSub: 'Plain Bangla scam alerts + fast dispute freeze window',
    },
    {
      bTitle: '5. Nano-Credit Over-Indebtedness',
      bSub: 'Automated sweeps & short 30-day cycles trap borrowers',
      pTitle: 'Clear APR Disclosure & Cooling-Off Rules',
      pSub: 'Flexible disaster rescheduling + transparent total cost',
    },
  ];

  const rowBlocks = pairs
    .map((item, idx) => {
      const y = 44 + idx * 62;
      return `
      <rect x="20" y="${y}" width="328" height="52" rx="4" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.1"/>
      <text x="32" y="${y + 20}" fill="#991B1B" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${item.bTitle}</text>
      <text x="32" y="${y + 38}" fill="#7F1D1D" font-family="Arial, sans-serif" font-size="9.8">${item.bSub}</text>

      <line x1="354" y1="${y + 26}" x2="398" y2="${y + 26}" stroke="${accent}" stroke-width="2"/>
      <polygon points="396,${y + 21} 406,${y + 26} 396,${y + 31}" fill="${accent}"/>

      <rect x="412" y="${y}" width="328" height="52" rx="4" fill="${accentSoft}" stroke="${accentMid}" stroke-width="1.1"/>
      <text x="424" y="${y + 20}" fill="${accent}" font-family="Arial, sans-serif" font-size="11" font-weight="bold">${item.pTitle}</text>
      <text x="424" y="${y + 38}" fill="${ink}" font-family="Arial, sans-serif" font-size="9.8">${item.pSub}</text>
      `;
    })
    .join('');

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF"/>
  <text x="184" y="26" text-anchor="middle" fill="#991B1B" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">STRUCTURAL BARRIERS (CHAPTER 5)</text>
  <text x="576" y="26" text-anchor="middle" fill="${accent}" font-family="Arial, sans-serif" font-size="11.5" font-weight="bold">TARGETED POLICY &amp; DESIGN REMEDIES (CHAPTER 6)</text>
  ${rowBlocks}
</svg>`;
  return { svg, width, height };
}

export function buildChartSvg(chart: ChartSpec, accent = '#166534'): RenderedSvgAsset {
  const maxVal = Math.max(
    ...chart.points.flatMap((p) => [p.value, p.secondaryValue ?? 0]),
    10
  );
  const niceMax = Math.ceil(maxVal / 20) * 20;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(niceMax * r));

  const svgWidth = 680;
  const svgHeight = 290;
  const padLeft = 58;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 64;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const groupWidth = plotW / chart.points.length;
  const hasSecondary = Boolean(chart.secondaryLabel);
  const barW = hasSecondary ? Math.min(30, groupWidth * 0.28) : Math.min(38, groupWidth * 0.42);
  const barGap = 6;

  const gridXml = ticks
    .map((tick) => {
      const y = padTop + plotH - (tick / niceMax) * plotH;
      return `
      <line x1="${padLeft}" y1="${y}" x2="${svgWidth - padRight}" y2="${y}" stroke="#E7E5E4" stroke-width="1"/>
      <text x="${padLeft - 8}" y="${y + 4}" text-anchor="end" fill="#57534E" font-size="10.5" font-family="monospace">${tick}</text>
      `;
    })
    .join('');

  const barsXml = chart.points
    .map((pt, idx) => {
      const center = padLeft + groupWidth * idx + groupWidth / 2;
      const h1 = (pt.value / niceMax) * plotH;
      const y1 = padTop + plotH - h1;
      const x1 = hasSecondary ? center - barW - barGap / 2 : center - barW / 2;

      const h2 =
        hasSecondary && pt.secondaryValue !== undefined
          ? (pt.secondaryValue / niceMax) * plotH
          : 0;
      const y2 = padTop + plotH - h2;
      const x2 = center + barGap / 2;

      return `
      <rect x="${x1}" y="${y1}" width="${barW}" height="${h1}" fill="${accent}" rx="1.5"/>
      <text x="${x1 + barW / 2}" y="${y1 - 5}" text-anchor="middle" fill="#1C1917" font-size="10" font-family="monospace">${pt.value}</text>
      ${
        hasSecondary && pt.secondaryValue !== undefined
          ? `<rect x="${x2}" y="${y2}" width="${barW}" height="${h2}" fill="#78716C" rx="1.5"/>
             <text x="${x2 + barW / 2}" y="${y2 - 5}" text-anchor="middle" fill="#44403C" font-size="10" font-family="monospace">${pt.secondaryValue}</text>`
          : ''
      }
      <text x="${center}" y="${padTop + plotH + 18}" text-anchor="middle" fill="#292524" font-size="10.5" font-family="Arial, sans-serif">${pt.label}</text>
      `;
    })
    .join('');

  const legendXml = hasSecondary
    ? `
    <rect x="190" y="${svgHeight - 22}" width="11" height="11" fill="${accent}"/>
    <text x="206" y="${svgHeight - 12}" fill="#292524" font-size="10.5" font-family="Arial, sans-serif">${chart.primaryLabel}</text>
    <rect x="395" y="${svgHeight - 22}" width="11" height="11" fill="#78716C"/>
    <text x="411" y="${svgHeight - 12}" fill="#292524" font-size="10.5" font-family="Arial, sans-serif">${chart.secondaryLabel}</text>
    `
    : `
    <rect x="275" y="${svgHeight - 22}" width="11" height="11" fill="${accent}"/>
    <text x="291" y="${svgHeight - 12}" fill="#292524" font-size="10.5" font-family="Arial, sans-serif">${chart.primaryLabel}</text>
    `;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgWidth} ${svgHeight}" width="${svgWidth}" height="${svgHeight}">
  <rect width="${svgWidth}" height="${svgHeight}" fill="#FFFFFF"/>
  ${gridXml}
  <text x="15" y="${padTop + plotH / 2}" text-anchor="middle" fill="#57534E" font-size="10.5" font-family="Arial, sans-serif" transform="rotate(-90 15 ${padTop + plotH / 2})">${chart.yAxisLabel}</text>
  <line x1="${padLeft}" y1="${padTop}" x2="${padLeft}" y2="${padTop + plotH}" stroke="#A8A29E" stroke-width="1.2"/>
  <line x1="${padLeft}" y1="${padTop + plotH}" x2="${svgWidth - padRight}" y2="${padTop + plotH}" stroke="#A8A29E" stroke-width="1.2"/>
  ${barsXml}
  ${legendXml}
</svg>`;

  return { svg, width: svgWidth, height: svgHeight };
}

export async function svgToPngBytes(
  asset: RenderedSvgAsset,
  scale = 2
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;

  return new Promise((resolve) => {
    const svgBlob = new Blob([asset.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = asset.width * scale;
        canvas.height = asset.height * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (!blob) {
            resolve(null);
            return;
          }
          blob
            .arrayBuffer()
            .then((buf) => resolve(new Uint8Array(buf)))
            .catch(() => resolve(null));
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };

    img.src = url;
  });
}

export async function loadLogoPngBytes(
  url: string,
  bgColor = '#FFFFFF',
  scale = 2
): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const rawBuf = await res.arrayBuffer();

    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return new Uint8Array(rawBuf);
    }

    const blob = new Blob([rawBuf], { type: 'image/png' });
    const objectUrl = URL.createObjectURL(blob);

    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = (img.naturalWidth || 146) * scale;
          const h = (img.naturalHeight || 213) * scale;
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(objectUrl);
            resolve(new Uint8Array(rawBuf));
            return;
          }
          ctx.fillStyle = bgColor;
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob((outBlob) => {
            URL.revokeObjectURL(objectUrl);
            if (!outBlob) {
              resolve(new Uint8Array(rawBuf));
              return;
            }
            outBlob
              .arrayBuffer()
              .then((buf) => resolve(new Uint8Array(buf)))
              .catch(() => resolve(new Uint8Array(rawBuf)));
          }, 'image/png');
        } catch {
          URL.revokeObjectURL(objectUrl);
          resolve(new Uint8Array(rawBuf));
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(new Uint8Array(rawBuf));
      };
      img.src = objectUrl;
    });
  } catch {
    return null;
  }
}
