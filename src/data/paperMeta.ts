import { AppendixItem, PaperMetadata, ReferenceItem } from '../types/paper';

export const COVER_LOGO_URL = '/assets/aistudio/image_402ee142.png';

export const DEFAULT_METADATA: PaperMetadata = {
  title: 'The Role of Mobile Financial Services (MFS) in Bringing Marginalized Populations under Financial Inclusion',
  subtitle: 'An Empirical and Structural Analysis of Access, Usage, and Socio-Economic Barriers',
  courseCode: 'Class: MBA, Session: 23–24',
  courseTitle: 'Master of Business Administration',
  studentName: 'Kanij Fatema Satu',
  studentId: 'REGI NO: 23326078796',
  classRoll: '442',
  department: 'Department of Management',
  university: 'Gurudayal Govt. College, Kishoreganj',
  collegeFull: 'Gurudayal Government College, Kishoreganj',
  instructorName: 'Gilbert Rema',
  instructorTitle: 'Associate Professor',
  submissionDate: 'November 2026',
  citationStyle: 'APA 7th Edition',
};

export const ACKNOWLEDGEMENTS = [
  'Writing a paper of this scope would not have been possible without the steady guidance of my course supervisor, whose comments during office hours pushed me to look past headline account-registration numbers and ask harder questions about who actually controls a mobile wallet inside a low-income household.',
  'I am also grateful to my classmates in the seminar group for reading early drafts of the literature review and pointing out where my comparison between East African and South Asian regulatory models needed tighter grounding in central bank circulars. Any remaining gaps in interpretation or synthesis are entirely my own.',
];

export const ABSTRACT_PARAGRAPHS = [
  'Over the past fifteen years, Mobile Financial Services (MFS) have shifted from an experimental remittance channel into primary payment infrastructure across developing economies. Yet headline statistics celebrating tens of millions of registered mobile wallets often obscure a more complicated reality on the ground. This paper examines how MFS brings marginalized populations—specifically rural smallholders, low-income women, urban informal workers, and climate-vulnerable households—under meaningful financial inclusion.',
  'Drawing on secondary records from Bangladesh Bank, the World Bank Global Findex database, GSMA assessments, and peer-reviewed field studies from South Asia and Sub-Saharan Africa, the analysis evaluates both the reach and the structural limits of agent-assisted mobile money ecosystems. The study integrates Davis’s Technology Acceptance Model (TAM), Rogers’s Diffusion of Innovations theory, and Amartya Sen’s Capability Approach to assess substantive economic agency beyond nominal account ownership.',
  'Findings show that MFS sharply lowers physical distance barriers, cuts domestic remittance costs, and strengthens shock-resilience—especially when paired with government-to-person (G2P) safety-net digitization and garment payroll shifts. Nevertheless, active usage among poorest quintiles remains constrained by tiered cash-out fee regressivity, gendered phone ownership gaps, rural agent liquidity shortfalls, and social-engineering fraud. The paper concludes with targeted policy recommendations covering wallet interoperability, micro-transaction fee relief, vernacular interfaces, and stronger consumer liability safeguards.',
];

export const KEYWORDS = [
  'Mobile Financial Services (MFS)',
  'Financial Inclusion',
  'Marginalized Populations',
  'Digital Remittances',
  'Gender Gap',
  'Agent Banking',
  'Capability Approach',
  'Bangladesh',
];

export const ACRONYMS: { term: string; full: string }[] = [
  { term: 'a2i', full: 'Aspire to Innovate (Cabinet Division & ICT Division)' },
  { term: 'AFI', full: 'Alliance for Financial Inclusion' },
  { term: 'BBS', full: 'Bangladesh Bureau of Statistics' },
  { term: 'BFIU', full: 'Bangladesh Financial Intelligence Unit' },
  { term: 'BIDS', full: 'Bangladesh Institute of Development Studies' },
  { term: 'CGAP', full: 'Consultative Group to Assist the Poor' },
  { term: 'CICO', full: 'Cash-In / Cash-Out' },
  { term: 'e-KYC', full: 'Electronic Know Your Customer' },
  { term: 'G2P', full: 'Government-to-Person' },
  { term: 'GSMA', full: 'GSM Association' },
  { term: 'IDTP', full: 'Interoperable Digital Transaction Platform (Binimoy)' },
  { term: 'MFI', full: 'Microfinance Institution' },
  { term: 'MFS', full: 'Mobile Financial Services' },
  { term: 'MNO', full: 'Mobile Network Operator' },
  { term: 'NFIS', full: 'National Financial Inclusion Strategy' },
  { term: 'NID', full: 'National Identity Card' },
  { term: 'NPSB', full: 'National Payment Switch Bangladesh' },
  { term: 'P2M', full: 'Person-to-Merchant' },
  { term: 'P2P', full: 'Person-to-Person' },
  { term: 'RMG', full: 'Ready-Made Garment' },
  { term: 'TAM', full: 'Technology Acceptance Model' },
  { term: 'USSD', full: 'Unstructured Supplementary Service Data' },
];

export const REFERENCES: ReferenceItem[] = [
  {
    id: 'ref-0a',
    citation:
      'a2i. (2020). Digital financial inclusion and grassroots FinTech initiatives in Bangladesh (Aspire to Innovate & UNDP Joint Brief). Government of the People’s Republic of Bangladesh.',
  },
  {
    id: 'ref-1',
    citation:
      'Aker, J. C., Boumnijel, R., McClelland, A., & Tierney, N. (2016). Payment mechanisms and antipoverty programs: Evidence from a mobile money cash transfer experiment in Niger. Economic Development and Cultural Change, 65(1), 1–37. https://doi.org/10.1086/687578',
  },
  {
    id: 'ref-2',
    citation:
      'Alliance for Financial Inclusion. (2022). Gender-inclusive finance and digital financial services: Regulatory lessons from South Asia. AFI Policy Note.',
  },
  {
    id: 'ref-3',
    citation:
      'Bangladesh Bank. (2018). Bangladesh Mobile Financial Services (MFS) Regulations, 2018 (Payment Systems Department Circular No. 04). Government of the People’s Republic of Bangladesh.',
  },
  {
    id: 'ref-3b',
    citation:
      'Bangladesh Bank & Ministry of Finance. (2021). National Financial Inclusion Strategy (NFIS-B), 2021–2026. Government of the People’s Republic of Bangladesh.',
  },
  {
    id: 'ref-4',
    citation:
      'Bangladesh Bank. (2022). Guidelines for Mobile Financial Services (MFS) Regulations, 2022. Payment Systems Department, Bangladesh Bank.',
  },
  {
    id: 'ref-5',
    citation:
      'Bangladesh Bank. (2025). Monthly summary statement of Mobile Financial Services (MFS) comparative data, 2018–2025. Payment Systems Department, Bangladesh Bank.',
  },
  {
    id: 'ref-6',
    citation:
      'Bangladesh Financial Intelligence Unit. (2020). Guidelines on electronic Know Your Customer (e-KYC) for financial institutions and MFS providers (BFIU Circular No. 25). Bangladesh Bank.',
  },
  {
    id: 'ref-7',
    citation:
      'Bateman, M., Duvendack, M., & Loubere, N. (2019). Is fin-tech the new panacea for poverty alleviation and local development? Contesting Suri and Jack’s M-Pesa findings published in Science. Review of African Political Economy, 46(161), 480–495.',
  },
  {
    id: 'ref-8',
    citation:
      'Beck, T., Demirgüç-Kunt, A., & Levine, R. (2007). Finance, inequality and the poor. Journal of Economic Growth, 12(1), 27–49.',
  },
  {
    id: 'ref-9',
    citation:
      'Breza, E., Kanz, M., & Klapper, L. (2020). Learning to navigate a new financial technology: Evidence from payroll accounts (NBER Working Paper No. 28249). National Bureau of Economic Research.',
  },
  {
    id: 'ref-10',
    citation:
      'Consultative Group to Assist the Poor. (2021). Protecting mobile money customers from social engineering fraud in emerging markets. World Bank Group.',
  },
  {
    id: 'ref-11',
    citation:
      'Davis, F. D. (1989). Perceived usefulness, perceived ease of use, and user acceptance of information technology. MIS Quarterly, 13(3), 319–340.',
  },
  {
    id: 'ref-12',
    citation:
      'Demirgüç-Kunt, A., Klapper, L., Singer, D., & Ansar, S. (2022). The Global Findex Database 2021: Financial inclusion, digital payments, and resilience in the age of COVID-19. World Bank Publications.',
  },
  {
    id: 'ref-13',
    citation:
      'Donovan, K. (2012). Mobile money for financial inclusion. In T. Kelly & M. Minges (Eds.), Information and communications for development 2012: Maximizing mobile (pp. 61–73). World Bank.',
  },
  {
    id: 'ref-14',
    citation:
      'Dupas, P., & Robinson, J. (2013). Savings constraints and microenterprise development: Evidence from a field experiment in Kenya. American Economic Journal: Applied Economics, 5(1), 163–192.',
  },
  {
    id: 'ref-15',
    citation:
      'GSMA. (2023). The Mobile Gender Gap Report 2023. GSM Association.',
  },
  {
    id: 'ref-16',
    citation:
      'GSMA. (2024). State of the Industry Report on Mobile Money 2024. GSM Association.',
  },
  {
    id: 'ref-17',
    citation:
      'Haque, M. M., & Rahman, M. S. (2023). Determinants of mobile financial services adoption among rural households in northern Bangladesh. South Asian Journal of Business Studies, 12(2), 214–231.',
  },
  {
    id: 'ref-18',
    citation:
      'InterMedia. (2020). Financial Inclusion Insights (FII) Bangladesh: Wave 6 survey report. Bill & Melinda Gates Foundation.',
  },
  {
    id: 'ref-19',
    citation:
      'Jack, W., & Suri, T. (2014). Risk sharing and transactions costs: Evidence from Kenya’s mobile money revolution. American Economic Review, 104(1), 183–223.',
  },
  {
    id: 'ref-20',
    citation:
      'Karlan, D., Kendall, J., Mann, R., Pande, R., Suri, T., & Zinman, J. (2016). Research and impacts of digital financial services (NBER Working Paper No. 22633). National Bureau of Economic Research.',
  },
  {
    id: 'ref-21',
    citation:
      'Khatun, F., Saadat, S. Y., & Ashraf, K. (2021). Digital financial inclusion in Bangladesh: Prospects and challenges for marginalized groups (CPD Working Paper No. 139). Centre for Policy Dialogue.',
  },
  {
    id: 'ref-22',
    citation:
      'Lee, J. N., Morduch, J., Ravindran, S., Shonchoy, A., & Zaman, H. (2021). Poverty and migration in the digital age: Experimental evidence on mobile banking in Bangladesh. American Economic Journal: Applied Economics, 13(1), 38–71.',
  },
  {
    id: 'ref-23',
    citation:
      'Mas, I., & Radcliffe, D. (2011). Mobile payments go viral: M-PESA in Kenya. Capco Institute Journal of Financial Transformation, 32, 169–182.',
  },
  {
    id: 'ref-24',
    citation:
      'Mbiti, I., & Weil, D. N. (2015). Mobile banking: The impact of M-Pesa in Kenya. In S. Edwards, S. Johnson, & D. N. Weil (Eds.), African successes, volume III: Modernization and development (pp. 247–293). University of Chicago Press.',
  },
  {
    id: 'ref-25',
    citation:
      'McKee, K., Kaffenberger, M., & Zimmerman, J. M. (2015). Doing digital finance right: The case for stronger mitigation of customer risks. CGAP Focus Note No. 103.',
  },
  {
    id: 'ref-26',
    citation:
      'Morduch, J. (1999). The microfinance promise. Journal of Economic Literature, 37(4), 1569–1614.',
  },
  {
    id: 'ref-27',
    citation:
      'Parvez, J., Islam, A., & Woodard, J. (2015). Mobile financial services in Bangladesh: A survey of current services, regulations, and usage in select USAID projects. FHI 360 / mSTAR.',
  },
  {
    id: 'ref-28',
    citation:
      'Rahman, M. H., & Akter, S. (2022). Wage digitization in Bangladesh’s ready-made garment sector: Worker autonomy and agent friction. Development Policy Review, 40(4), e12598.',
  },
  {
    id: 'ref-29',
    citation:
      'Rogers, E. M. (2003). Diffusion of innovations (5th ed.). Free Press.',
  },
  {
    id: 'ref-30',
    citation:
      'Sarma, M., & Pais, J. (2011). Financial inclusion and development. Journal of International Development, 23(5), 613–628.',
  },
  {
    id: 'ref-31',
    citation:
      'Sen, A. (1999). Development as freedom. Oxford University Press.',
  },
  {
    id: 'ref-32',
    citation:
      'Suri, T., & Jack, W. (2016). The long-run poverty and gender impacts of mobile money. Science, 354(6317), 1288–1292.',
  },
  {
    id: 'ref-33',
    citation:
      'World Bank. (2014). Global Financial Development Report 2014: Financial inclusion. World Bank Publications.',
  },
  {
    id: 'ref-34',
    citation:
      'Zaman, H. (2013). Microfinance in Bangladesh: Growth, achievements, and lessons. In M. Hossain (Ed.), Bangladesh’s development: Priorities and challenges (pp. 175–194). University Press Limited.',
  },
];

export const APPENDICES: AppendixItem[] = [
  {
    id: 'appendix-a',
    label: 'Appendix A',
    title: 'Analytical Matrix Mapping Inclusion Dimensions to MFS Capabilities and Risks',
    intro:
      'The matrix below synthesizes the relationship between the four core dimensions of financial inclusion used in this paper (physical access, active usage, affordability, and consumer protection) and the empirical mechanisms observed across marginalized user groups.',
    items: [
      {
        heading: '1. Physical Access & Proximity',
        detail:
          'MFS Mechanism: Ubiquitous human Cash-In/Cash-Out (CICO) agents embedded in village bazaars and peri-urban neighborhoods. Primary Beneficiaries: Rural smallholders, elderly allowance recipients, char residents. Structural Friction: Seasonal cash-float exhaustion at remote agent kiosks; telecom signal dead zones.',
      },
      {
        heading: '2. Active Usage & Liquidity Management',
        detail:
          'MFS Mechanism: Real-time Person-to-Person (P2P) remittances, digital wage receipts, and G2P transfers. Primary Beneficiaries: Urban garment workers, rickshaw pullers, rural female household heads. Structural Friction: Rapid cash-out behavior ("mailbox effect") where wallets are emptied immediately upon receipt due to limited rural merchant acceptance.',
      },
      {
        heading: '3. Affordability & Fee Proportionality',
        detail:
          'MFS Mechanism: Zero-minimum-balance accounts and low-entry USSD menus (*247#, *167#) compatible with feature phones. Primary Beneficiaries: Daily-wage earners and ultra-poor savers. Structural Friction: Flat percentage cash-out charges (1.40%–1.85%) fall disproportionately on high-frequency, low-value withdrawals.',
      },
      {
        heading: '4. Autonomy, Trust & Consumer Protection',
        detail:
          'MFS Mechanism: PIN-protected personal wallets, automated SMS transaction receipts, and e-KYC verification. Primary Beneficiaries: Low-income women and first-generation account holders. Structural Friction: Social-engineering scams, shared family SIM registration, and opaque dispute-resolution timelines.',
      },
    ],
  },
  {
    id: 'appendix-b',
    label: 'Appendix B',
    title: 'Proposed Semi-Structured Field Survey Instrument for Marginalized MFS Users',
    intro:
      'To guide future empirical validation of the secondary findings presented in Chapters 4 and 5, the following module outlines key non-leading questions designed for household-level field interviews in rural and peri-urban settlements.',
    items: [
      {
        heading: 'Module 1: Device Ownership and Account Control',
        detail:
          'Questions examine whether the respondent owns a personal SIM registered under their own National Identity Card (NID), whether the handset is shared with a spouse or adult child, and who physically enters the PIN during routine transactions.',
      },
      {
        heading: 'Module 2: Transaction Frequency and Cash-Out Behavior',
        detail:
          'Questions trace the lifecycle of incoming funds (remittance, garment wage, or G2P allowance), recording how many hours or days money remains in digital form, how much is withdrawn immediately, and why merchants in the local bazaar accept or refuse P2M payments.',
      },
      {
        heading: 'Module 3: Agent Dependency and Hidden Costs',
        detail:
          'Questions document whether respondents conduct self-initiated USSD/app transfers or rely on local agents to dial codes on their behalf, and whether informal overcharging or travel costs occur when the nearest agent lacks cash liquidity.',
      },
      {
        heading: 'Module 4: Shock Coping and Risk Exposure',
        detail:
          'Questions capture how households financed unexpected medical bills or flood disruptions over the preceding twelve months, alongside any exposure to fraudulent calls, mistaken transfers, or unresolved customer-care complaints.',
      },
    ],
  },
  {
    id: 'appendix-c',
    label: 'Appendix C',
    title: 'Chronology of Key MFS Regulatory and Market Milestones in Bangladesh (2011–2025)',
    intro:
      'Because Bangladesh serves as the primary empirical anchor in Chapters 3 through 5, this chronology summarizes the regulatory shifts that transformed mobile wallets from an experimental bank-led pilot into national financial infrastructure.',
    items: [
      {
        heading: '2011 — Initial Bank-Led MFS Guidelines',
        detail:
          'Bangladesh Bank issued its foundational mobile financial services guidelines, establishing a bank-led model (minimum 51% bank equity) and enabling commercial deployments such as Dutch-Bangla Bank Rocket and BRAC Bank’s bKash.',
      },
      {
        heading: '2018 — Revised Bangladesh MFS Regulations',
        detail:
          'Formalized risk-management requirements, tightened agent oversight and daily transaction ceilings, and clarified trust-cum-settlement account safeguards requiring 100% liquidity backing in scheduled commercial banks.',
  },
      {
        heading: '2019–2020 — Nagad Launch, e-KYC Circular, and COVID-19 G2P Scale-Up',
        detail:
          'Bangladesh Post Office’s Nagad entered the market with simplified USSD onboarding; BFIU introduced formal e-KYC guidelines in early 2020; and emergency pandemic relief plus RMG stimulus payrolls drove millions of first-time accounts among factory workers and low-income families.',
      },
      {
        heading: '2022–2025 — Interoperability (Binimoy) and Digital Nano-Credit Pilots',
        detail:
          'Updated MFS Regulations (2022) accommodated broader PSP participation and digital credit partnerships, while the launch of Binimoy (IDTP) initiated cross-wallet and bank-to-MFS interoperability alongside growing regulatory scrutiny of fee structures and agent fraud.',
      },
    ],
  },
];
