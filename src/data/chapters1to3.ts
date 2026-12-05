import { PaperChapter } from '../types/paper';

export const CHAPTERS_1_TO_3: PaperChapter[] = [
  {
    id: 'chapter-1',
    number: 1,
    title: 'Introduction',
    sections: [
      {
        id: 'sec-1-1',
        number: '1.1',
        title: 'Background of the Study',
        paragraphs: [
          'For most of the twentieth century, formal banking was organized around an implicit assumption of physical proximity and verifiable collateral. A household that wanted to keep savings safe from theft, borrow against seasonal cash flows, or receive money from a relative working in another city had to deal with brick-and-mortar branches designed primarily for salaried urban employees and established businesses. In low-income economies, that institutional design left the majority of adults outside the formal financial perimeter. According to the World Bank’s Global Findex data, hundreds of millions of working-age adults across South Asia and Sub-Saharan Africa still relied almost entirely on cash kept under mattresses, informal rotating savings groups, or costly neighborhood moneylenders well into the 2000s (Demirgüç-Kunt et al., 2022).',
          'Over the past fifteen years, Mobile Financial Services (MFS) have altered this landscape more rapidly than conventional bank-branch expansion ever managed. By linking stored-value digital wallets to basic mobile phone numbers and converting neighborhood grocery shops, pharmacies, and telecom kiosks into human Cash-In/Cash-Out (CICO) agents, MFS providers bypassed the high fixed costs of physical banking infrastructure (Mas & Radcliffe, 2011). In Bangladesh, for example, services such as bKash, Rocket, and Nagad grew from small remittance experiments in the early 2010s into nationwide payment rails handling billions of dollars in monthly volume (Bangladesh Bank, 2025). Similar trajectories unfolded in Kenya through M-Pesa and across parts of West Africa and Southeast Asia (GSMA, 2024).',
          'Yet the speed of this expansion has created a curious analytical gap. Early policy commentary often treated mobile money registration as synonymous with full financial inclusion, celebrating headline figures whenever tens of millions of new accounts appeared on central bank ledgers. Closer inspection reveals a much less uniform story. Having an active SIM-linked wallet does not automatically translate into sustained savings, affordable credit, or independent financial agency—especially for people living at the economic, geographic, or social margins. Understanding what MFS actually achieves for marginalized populations requires looking past aggregate transaction totals and examining how poor households use, trust, pay for, and sometimes struggle with these platforms in everyday life.',
        ],
      },
      {
        id: 'sec-1-2',
        number: 1.2 + '',
        title: 'Problem Statement: The Persistence of Financial Exclusion',
        paragraphs: [
          'Financial exclusion rarely stems from a single barrier; rather, it reflects an overlapping set of geographic, economic, and documentary hurdles that reinforce one another. In rural districts, riverine chars, and haor wetlands, conventional commercial banks find little commercial incentive to operate full-service branches because average deposit balances are small and administrative overhead is high (Beck et al., 2007). Even where a bank branch exists at the sub-district headquarters, a daily-wage agricultural laborer or female home-based worker faces steep indirect costs: bus fares, half a day of lost wages, intimidating paperwork, and minimum-balance requirements that lock up scarce working capital.',
          'Although microfinance institutions (MFIs) historically stepped into part of this void through group-lending models, traditional microcredit carried its own rigidities. Weekly repayment schedules and physical center meetings offered vital discipline for small-enterprise loans, yet they were poorly suited to instant domestic remittances, flexible short-term liquidity storage, or emergency transfers during sudden floods and health shocks (Morduch, 1999; Zaman, 2013). Meanwhile, informal cash transfer channels—such as sending money home with a trusted bus driver or acquaintance—exposed migrant workers to theft, delay, and social obligation.',
          'The core problem examined in this paper is therefore twofold. First, while MFS platforms have demonstrably narrowed the physical access gap for unbanked citizens, serious questions remain about whether marginalized users move beyond one-way cash withdrawals—what practitioners call the "mailbox effect"—toward deeper financial inclusion such as digital saving, merchant payments, and resilience against income shocks (Karlan et al., 2016). Second, emerging evidence suggests that structural barriers have not disappeared; instead, they have shifted shape into digital literacy deficits, gendered gaps in mobile phone ownership, regressive percentage-based cash-out fees, and rising vulnerability to social-engineering fraud (CGAP, 2021; GSMA, 2023). Figure 1 contrasts these traditional banking barriers against the practical entry solutions offered by MFS.',
        ],
        diagram: {
          id: 'diagram-1',
          number: 'Figure 1',
          title: 'Four-Pillar Practical Comparison: Traditional Bank Exclusion vs. Mobile Financial Inclusion',
          kind: 'exclusion-gap',
          caption: 'Side-by-side illustration of why conventional brick-and-mortar banks exclude low-income rural households and how agent-assisted MFS removes entry friction.',
          sourceNote: 'Source: Author’s practical synthesis drawing on Beck et al. (2007), Mas & Radcliffe (2011), and BFIU e-KYC guidelines (2020).',
        },
      },
      {
        id: 'sec-1-3',
        number: '1.3',
        title: 'Research Objectives and Guiding Questions',
        paragraphs: [
          'The central objective of this term paper is to evaluate the empirical and structural role of Mobile Financial Services in bringing marginalized populations under meaningful financial inclusion, with primary grounding in Bangladesh’s MFS experience alongside comparative insights from Sub-Saharan Africa and South Asia. Rather than taking either a uncritically celebratory or purely skeptical stance, the paper seeks to distinguish areas where mobile wallets clearly expand economic capability from areas where market design and social inequality blunt their impact.',
          'Specifically, the study pursues four interrelated research questions. First, how have the regulatory architecture and agent-network economics of MFS enabled rapid outreach to demographics previously bypassed by traditional commercial banks? Second, in what concrete ways do distinct marginalized segments—rural smallholders, low-income women, urban informal laborers, and climate-vulnerable households—utilize MFS for consumption smoothing, remittance reception, and safety-net access? Third, what economic, technological, and socio-cultural barriers prevent registered marginalized users from transitioning into active, autonomous digital financial participants? Fourth, what policy reforms and provider-level design changes are required to make MFS fairer, safer, and genuinely inclusive for bottom-quintile households?',
        ],
      },
      {
        id: 'sec-1-4',
        number: '1.4',
        title: 'Significance and Scope of the Study',
        paragraphs: [
          'Examining financial inclusion through the lens of marginalized groups is academically and practically urgent for at least three reasons. First, financial inclusion is increasingly recognized not as an isolated banking metric, but as an enabling mechanism linked to household consumption stability, female labor participation, and climate-shock recovery (Demirgüç-Kunt et al., 2022; Suri & Jack, 2016). Second, national governments and donor agencies now route massive social protection budgets—including old-age stipends, widow allowances, maternal health cash transfers, and emergency disaster relief—directly through MFS rails. If those rails suffer from agent overcharging, weak consumer recourse, or intra-household capture, public welfare policy itself becomes compromised.',
          'In terms of scope, this paper conducts a structured secondary-data synthesis and qualitative policy review covering the period from roughly 2011 to 2025. While comparative empirical benchmarks are drawn from Kenya’s M-Pesa and India’s digital public infrastructure, the empirical anchor of the analysis rests on Bangladesh because of its status as one of the world’s largest bank-led MFS markets and its unusually rich documentation by Bangladesh Bank, the Centre for Policy Dialogue (CPD), and randomized field studies (Khatun et al., 2021; Lee et al., 2021). The study focuses specifically on low-income and structurally excluded populations rather than middle-class urban e-commerce consumers.',
        ],
      },
      {
        id: 'sec-1-5',
        number: '1.5',
        title: 'Operational Definitions and Organization of the Paper',
        paragraphs: [
          'To avoid conceptual ambiguity, three terms recur throughout the discussion in defined senses. Financial inclusion refers to timely, affordable, and safe access to useful formal financial products—transactions, payments, savings, credit, and insurance—delivered in a responsible and sustainable manner (World Bank, 2014). Mobile Financial Services (MFS) denote financial transactions conducted via a mobile phone, either through Unstructured Supplementary Service Data (USSD) menus on basic feature phones or smartphone applications, backed by regulated trust accounts and human agent networks (Bangladesh Bank, 2018). Marginalized populations encompass individuals and households facing systemic exclusion from mainstream economic institutions due to poverty, rural remoteness, gender norms, informal employment status, or limited formal schooling.',
          'The remainder of the paper proceeds across five additional chapters. Chapter 2 reviews the scholarly literature and constructs a multi-lens theoretical framework combining technology adoption with human capability theory. Chapter 3 traces the institutional and technical architecture of MFS, including empirical growth trends in Bangladesh. Chapter 4 investigates concrete outcomes across four marginalized segments: rural farmers, low-income women, urban migrant laborers, and climate-affected communities. Chapter 5 turns to structural limitations, fee regressivity, liquidity bottlenecks, and fraud risks. Finally, Chapter 6 synthesizes the findings and offers actionable recommendations for central banks, service providers, and development practitioners.',
        ],
      },
    ],
  },
  {
    id: 'chapter-2',
    number: 2,
    title: 'Literature Review and Theoretical Framework',
    sections: [
      {
        id: 'sec-2-1',
        number: '2.1',
        title: 'Conceptualizing Financial Inclusion Beyond Account Ownership',
        paragraphs: [
          'Early development economics tended to equate financial depth with macroeconomic ratios such as domestic credit to GDP, paying relatively little attention to how broadly those financial services were distributed across income deciles (Beck et al., 2007). As empirical household surveys improved during the late 2000s, scholars began distinguishing financial depth from financial outreach. Sarma and Pais (2011) proposed a multidimensional index of financial inclusion incorporating banking penetration, physical availability of service outlets, and actual usage intensity, demonstrating a strong correlation between broader inclusion and higher human development scores.',
          'Subsequent work by the World Bank and the Consultative Group to Assist the Poor (CGAP) sharpened an essential distinction between nominal access and active usage. Simply owning an account—often opened under a government campaign or mandatory factory payroll shift—does not yield welfare gains if the account sits dormant or is emptied completely within hours of a deposit (Demirgüç-Kunt et al., 2022). In their evaluation of newly opened payroll accounts in Bangladesh, Breza et al. (2020) found that workers initially treated digital accounts merely as cash-withdrawal conduits until repeated exposure taught them how to leave small precautionary balances inside the wallet. Meaningful inclusion therefore requires three concurrent conditions: convenient entry, sustained functional usage, and genuine user agency free from coercion or hidden fees.',
        ],
      },
      {
        id: 'sec-2-2',
        number: '2.2',
        title: 'Theoretical Foundations: TAM, Diffusion Theory, and the Capability Approach',
        paragraphs: [
          'Because MFS sits at the intersection of digital technology, social networks, and household welfare, no single theoretical model captures the full adoption and inclusion process. This paper integrates three complementary frameworks to analyze both why marginalized people adopt mobile money and what substantive freedoms they derive from doing so.',
          'First, Davis’s (1989) Technology Acceptance Model (TAM) explains initial behavioral intention through two cognitive judgments: perceived usefulness (PU) and perceived ease of use (PEOU). Among low-literacy users, PEOU carries disproportionate weight. When a mobile wallet requires navigating multi-screen English menus or memorizing complex alphanumeric strings, potential users experience cognitive anxiety and abandon self-service in favor of relying on an agent—or avoiding the platform altogether (Haque & Rahman, 2023). Conversely, when a rural migrant immediately sees that sending money home via USSD takes thirty seconds instead of three days of travel, perceived usefulness rises sharply enough to overcome initial hesitation.',
          'Second, Rogers’s (2003) Diffusion of Innovations theory illuminates how MFS spreads across tightly knit rural communities where formal advertising has limited credibility. Rogers identified five attributes governing adoption speed: relative advantage, compatibility with existing habits, complexity, trialability, and observability. Mobile money exhibits unusually high observability in village settings. When neighbors witness an elderly widow collecting her government stipend from a nearby shopkeeper without paying middlemen, or see a shop owner settling wholesale invoices instantly by phone, trust diffuses horizontally through social proof rather than top-down institutional marketing (Donovan, 2012).',
          'Third, while TAM and Diffusion theory explain adoption mechanics, they remain largely silent on whether financial tools actually improve human well-being. Amartya Sen’s (1999) Capability Approach fills that normative gap by shifting focus from commodity ownership—having a phone or an account—to "capabilities," meaning the real freedoms individuals possess to lead lives they have reason to value. Through Sen’s lens, an MFS account matters not because it registers a digital ledger entry, but because it expands a female garment worker’s capability to safeguard earnings from household appropriation, enables a smallholder to keep children in school during a lean harvest season, or allows a flood-displaced family to mobilize kin support rapidly without falling into predatory debt. Figure 2 synthesizes how these three theoretical layers connect technology entry to substantive household welfare.',
        ],
        diagram: {
          id: 'diagram-2',
          number: 'Figure 2',
          title: 'Integrated Theoretical Model: From Technology Adoption to Substantive Financial Capability',
          kind: 'theoretical-model',
          caption: 'Conceptual framework linking individual usability (TAM), village social proof (Diffusion Theory), and real economic freedoms (Sen’s Capability Approach).',
          sourceNote: 'Source: Author’s theoretical synthesis adapted from Davis (1989), Rogers (2003), and Sen (1999).',
        },
      },
      {
        id: 'sec-2-3',
        number: '2.3',
        title: 'Empirical Evidence from Sub-Saharan Africa and South Asia',
        paragraphs: [
          'The global empirical literature on mobile money remains anchored in East Africa, where Kenya’s M-Pesa became an early natural laboratory. In an influential panel study, Jack and Suri (2014) demonstrated that households connected to mobile money experienced virtually no drop in per-capita consumption following negative income shocks such as illness or crop loss, whereas non-user households suffered a seven percent consumption decline. The mechanism was straightforward: lower transaction costs widened the geographic pool of friends and relatives able to send small, timely transfers during emergencies.',
          'In a follow-up longitudinal investigation published in Science, Suri and Jack (2016) estimated that expanding M-Pesa agent density lifted roughly 194,000 Kenyan households—around two percent of the national population—out of extreme poverty between 2008 and 2014, with particularly pronounced occupational shifts among female-headed households moving from subsistence farming into petty retail trade. However, that optimistic conclusion provoked rigorous methodological pushback. Bateman et al. (2019) argued that Suri and Jack understated the risks of over-indebtedness once digital microcredit proliferated atop mobile money rails, and cautioned against extrapolating Kenya’s near-monopoly telecom trajectory to regions with weaker social safety nets or fragmented markets.',
          'South Asian field experiments add vital nuance to this debate. In Bangladesh, Lee et al. (2021) conducted a randomized controlled trial encouraging rural-to-urban migrants from northern districts (Gaibandha) and their sending households to adopt bKash. Over a one-year horizon, active migrant adopters remitted twenty-six percent more money back to rural villages, enabling recipient families to increase consumption by roughly seven and a half percent and reduce extreme seasonal hunger during the monga lean period—though researchers also noted higher self-reported stress among urban migrants working overtime to meet family remittance requests. In Niger, Aker et al. (2016) similarly found that delivering drought-relief cash transfers via mobile money rather than physical cash envelopes reduced administrative travel time for recipients by more than three hours per payout cycle and improved dietary diversity among female-headed households.',
        ],
      },
      {
        id: 'sec-2-4',
        number: '2.4',
        title: 'Synthesis of Research Gaps in Marginalized Contexts',
        paragraphs: [
          'Across this growing body of research, three persistent blind spots stand out. First, a disproportionate share of published impact evaluations dates from the first wave of P2P remittance adoption (2010–2018), before electronic Know Your Customer (e-KYC) onboarding, pandemic-era G2P digitization, and smartphone app ecosystems reshaped user behavior. Second, aggregate national inclusion statistics frequently rely on supply-side provider logs that count multiple wallets held by the same urban consumer while masking dormant or proxy-operated accounts in poorer rural sub-districts.',
          'Third, scholarly analyses of MFS in South Asia often examine either macroeconomic transaction volume or narrow user-satisfaction surveys in isolation, leaving a gap between macro-level regulatory design and micro-level lived barriers. By bringing together central bank time-series data, structural gender and fee critiques, and capability-centered evaluation, the present study aims to offer a more grounded assessment of where MFS succeeds—and where it still falls short—for marginalized populations.',
        ],
      },
    ],
  },
  {
    id: 'chapter-3',
    number: 3,
    title: 'Evolution and Architecture of Mobile Financial Services',
    sections: [
      {
        id: 'sec-3-1',
        number: '3.1',
        title: 'From Brick-and-Mortar Banking to Agent-Assisted Digital Ecosystems',
        paragraphs: [
          'To appreciate why MFS penetrated areas that commercial banks ignored for decades, it helps to examine the underlying cost structure of retail finance. A traditional full-service bank branch requires leased or owned real estate, armored cash transport, security guards, utility backups, and salaried tellers. Those fixed costs force banks to prioritize high-value corporate accounts and affluent urban neighborhoods where fee and interest margins cover overhead (Mas & Radcliffe, 2011). Extending the same branch architecture into a thinly populated river island or remote agricultural union is financially unviable under conventional commercial banking ratios.',
          'Mobile financial services inverted this cost equation by separating customer-facing cash handling from back-end ledger settlement. Instead of constructing dedicated buildings, MFS operators recruited existing retail entrepreneurs—local tea-stall owners, mobile recharge vendors, seed dealers, and corner grocers—to act as human CICO agents. Because these merchants already paid shop rent and kept daily cash tills from selling everyday goods, handling mobile deposits and withdrawals represented an incremental revenue stream earned via per-transaction commissions rather than fixed salaries (Parvez et al., 2015). Customers gained neighborhood-level access within walking distance, often during evening hours long after formal banks had locked their doors.',
          'Crucially, early MFS platforms avoided over-engineering the consumer interface. By building transactions on USSD session protocols (*247# or *167#), providers ensured that a user holding an inexpensive feature phone with zero mobile internet data could check balances, send money, and authorize cash-outs over basic 2G GSM voice channels. That deliberate low-tech compatibility proved decisive for reaching agricultural laborers, domestic workers, and older adults who neither owned smartphones nor trusted internet banking portals.',
        ],
      },
      {
        id: 'sec-3-2',
        number: '3.2',
        title: 'Structural Evolution in Bangladesh: Regulatory Frameworks and Market Players',
        paragraphs: [
          'Global MFS regulation generally evolved along two institutional pathways: telecom-led models (exemplified by Kenya’s Safaricom M-Pesa) and bank-led models (adopted by Bangladesh Bank in 2011). Fearing systemic liquidity risks and money-laundering vulnerabilities if telecom operators held public deposits outside central bank supervision, Bangladesh Bank mandated that MFS subsidiaries must be led by scheduled commercial banks holding at least fifty-one percent equity control (Bangladesh Bank, 2018). Under this model, every unit of electronic value circulating in customer wallets must be backed one-for-one in safeguarded trust-cum-settlement accounts at licensed commercial banks.',
          'Within that bank-led framework, Dutch-Bangla Bank’s ROCKET and BRAC Bank’s subsidiary bKash launched in 2011 and quickly established distinct operational footprints. bKash in particular invested aggressively in rural agent liquidity distribution and simple brand recognition, transforming pink-and-white agent signboards into ubiquitous landmarks across rural bazaars. In 2019, the Bangladesh Post Office entered the market with Nagad under a digital financial service arrangement, introducing instant USSD-based account registration using National Identity (NID) verification that sharply accelerated competition and prompted reductions in baseline transaction charges (Khatun et al., 2021).',
          'At the broader policy level, financial inclusion through digital channels became an explicit national priority under the National Financial Inclusion Strategy (NFIS-B), initiated around 2019–2021 to connect grassroots communities—including rural farmers, fishers, and small traders—to transparent markets and fair pricing (Bangladesh Bank & Ministry of Finance, 2021). Parallel public-sector partnerships between the Aspire to Innovate (a2i) program and the United Nations Development Programme (UNDP) expanded digital access points and promoted FinTech-enabled public service delivery in rural unions (a2i, 2020). Subsequent regulatory updates reinforced this expansion: in early 2020, the Bangladesh Financial Intelligence Unit (BFIU) issued formal electronic Know Your Customer (e-KYC) guidelines, cutting account opening from days of paper verification to minutes (BFIU, 2020), while updated MFS Regulations in 2022 broadened institutional participation and laid the groundwork for the Interoperable Digital Transaction Platform (IDTP), branded as Binimoy (Bangladesh Bank, 2022).',
          'Today, Bangladesh’s regulated mobile financial landscape spans fourteen active providers across private commercial banks, state-owned banks, Islami Shari’ah-based banks, and postal/telecom joint ventures. While bKash, Nagad, and ROCKET command the largest transaction shares, state-backed and specialized platforms such as উপায় (Upay), Sonali e-Wallet, Rupali Bank, Trust Axiata Pay (tap), mCash, MYCash, and Islamic Wallet widen institutional and regional reach. Table 1 lists these fourteen MFS and bank-led e-wallet services operating across Bangladesh.',
        ],
        table: {
          id: 'table-1',
          number: 'Table 1',
          title: 'Licensed Mobile Financial Services (MFS) & E-Wallet Providers Operating in Bangladesh',
          headers: [
            'Sl No.',
            'Name of the MFS Service',
            'Parent / Sponsoring Institution',
          ],
          rows: [
            ['1.', 'bKash', 'BRAC Bank PLC (Subsidiary)'],
            ['2.', 'ROCKET', 'Dutch-Bangla Bank PLC'],
            ['3.', 'Nagad', 'Bangladesh Post Office'],
            ['4.', 'MYCash', 'Mercantile Bank PLC'],
            ['5.', 'mCash', 'Islami Bank Bangladesh PLC'],
            ['6.', 'Trust Axiata Pay (tap)', 'Trust Bank PLC & Axiata Digital Services'],
            ['7.', 'FirstCash', 'First Security Islami Bank PLC'],
            ['8.', 'উপায় (Upay)', 'UCB Fintech Company Ltd. (United Commercial Bank)'],
            ['9.', 'OK Wallet', 'ONE Bank PLC'],
            ['10.', 'Rupali Bank', 'Rupali Bank PLC (SureCash / Rupali Cash)'],
            ['11.', 'TeleCash', 'Southeast Bank PLC'],
            ['12.', 'Islamic Wallet', 'Al-Arafah Islami Bank PLC'],
            ['13.', 'Meghna Pay', 'Meghna Bank PLC'],
            ['14.', 'Sonali e-Wallet', 'Sonali Bank PLC'],
          ],
          sourceNote:
            'Source: Compiled from Bangladesh Bank Payment Systems Department licensed MFS directory and industry disclosures (2020–2025).',
        },
      },
      {
        id: 'sec-3-3',
        number: '3.3',
        title: 'Core Service Typologies and Value-Chain Mechanics',
        paragraphs: [
          'Although popular conversation often treats MFS as a single product, marginalized users interact with a layered suite of functions that carry very different inclusion implications. At the entry tier sit Cash-In and Cash-Out (CICO) operations alongside domestic Person-to-Person (P2P) transfers. For millions of low-income households, P2P remittance remains the primary anchor service: a construction worker in Dhaka or Chattogram deposits physical taka notes at a street-side agent and sends the digital balance instantaneously to a spouse or aging parent in a distant district, who withdraws cash minutes later from a village shop.',
          'A second layer consists of institutional bulk disbursements—specifically Government-to-Person (G2P) welfare stipends and private-sector payroll digitization in export-oriented factories—alongside Person-to-Merchant (P2M) retail and utility payments. When electricity bills, school fees, or microfinance loan installments are paid digitally, marginalized users save travel time and gain verifiable digital receipts that reduce petty corruption or billing disputes. At the frontier sits a third layer comprising wallet-linked micro-savings schemes and algorithmic digital nano-credit, piloted through partnerships between MFS providers and commercial banks. As illustrated in Figure 3, Bangladesh’s bank-led ecosystem channels these inbound flows through regulated trust accounts down to neighborhood CICO agents, though sparse rural merchant acceptance still triggers immediate cash-out behavior.',
        ],
        diagram: {
          id: 'diagram-3',
          number: 'Figure 3',
          title: 'Operational Architecture and Value-Chain Flow of Bangladesh’s Bank-Led MFS Ecosystem',
          kind: 'mfs-ecosystem',
          caption: 'End-to-end schematic connecting urban remittances, factory payrolls, and G2P safety nets through central-bank-supervised platforms to 1.84 million local agents.',
          sourceNote: 'Source: Author’s schematic based on Bangladesh Bank MFS Regulations (2022) and BFIU e-KYC guidelines (2020).',
        },
      },
      {
        id: 'sec-3-4',
        number: '3.4',
        title: 'Empirical Growth Trajectory and Account Penetration (2018–2025)',
        paragraphs: [
          'Official time-series disclosures from Bangladesh Bank illustrate the extraordinary scale achieved by mobile financial rails over a relatively short seven-year window. Between December 2018 and mid-2025, total registered MFS accounts more than tripled from roughly 67.5 million to over 238 million—a figure exceeding the country’s adult population because many consumers maintain wallets across multiple providers to take advantage of promotional fee waivers or agent availability (Bangladesh Bank, 2025). More revealing than raw registrations, however, is the steady rise in active accounts (defined as wallets recording at least one transaction within ninety days) and total monthly transaction value.',
          'Table 2 summarizes key operational indicators across this expansion period, while Figure 4 plots the diverging trajectory between total registered wallets and active ninety-day accounts alongside monthly transaction throughput. The visual gap between the two account curves underscores a central theme of this study: physical and regulatory onboarding has outpaced deep, habitual financial engagement, particularly once one disaggregates rural female and ultra-poor users from urban multi-wallet holders.',
        ],
        table: {
          id: 'table-2',
          number: 'Table 2',
          title: 'Growth of Mobile Financial Services (MFS) Indicators in Bangladesh (2018–2025)',
          headers: [
            'Indicator (Year-End / Mid-Year)',
            '2018',
            '2020',
            '2022',
            '2024',
            '2025 (Est.)',
          ],
          rows: [
            ['Registered MFS Accounts (Millions)', '67.5', '99.3', '191.1', '231.4', '238.6'],
            ['Active Accounts — 90-Day (Millions)', '37.3', '32.4', '57.6', '86.2', '91.4'],
            ['Registered Agents (Thousands)', '886', '1,059', '1,554', '1,785', '1,842'],
            ['Monthly Transaction Volume (BDT Billion)', '318.2', '565.6', '961.3', '1,485.0', '1,620.5'],
            ['Rural Share of Total Accounts (%)', '54.2%', '55.8%', '56.4%', '57.1%', '57.6%'],
          ],
          sourceNote:
            'Source: Compiled from Bangladesh Bank Payment Systems Department (2018–2025) comparative MFS monthly statements. Note: 2025 figures reflect mid-year annualized reporting.',
        },
        chart: {
          id: 'chart-1',
          number: 'Figure 4',
          title: 'Registered vs. 90-Day Active MFS Accounts in Bangladesh (2018–2025)',
          yAxisLabel: 'Accounts (Millions)',
          primaryLabel: 'Registered Accounts (M)',
          secondaryLabel: '90-Day Active Accounts (M)',
          unit: 'M',
          points: [
            { label: '2018', value: 67.5, secondaryValue: 37.3 },
            { label: '2020', value: 99.3, secondaryValue: 32.4 },
            { label: '2022', value: 191.1, secondaryValue: 57.6 },
            { label: '2024', value: 231.4, secondaryValue: 86.2 },
            { label: '2025', value: 238.6, secondaryValue: 91.4 },
          ],
          sourceNote:
            'Source: Author’s visualization based on Bangladesh Bank Payment Systems Department comparative reports (2025).',
        },
      },
      {
        id: 'sec-3-5',
        number: '3.5',
        title: 'Comparative Institutional Lessons: M-Pesa, India’s JAM Trinity, and Bangladesh',
        paragraphs: [
          'Comparing Bangladesh’s bank-led MFS trajectory with Kenya’s telecom-led M-Pesa and India’s public-rail model illuminates how regulatory choices shape who captures inclusion gains. In Kenya, Safaricom’s dominant market share allowed M-Pesa to scale rapidly with minimal initial coordination friction, creating dense rural liquidity within five years (Mas & Radcliffe, 2011; Mbiti & Weil, 2015). Yet that single-operator dominance also locked customers into a closed ecosystem for over a decade and left regulators scrambling later to enforce cross-network wallet interoperability and curb pricing power.',
          'India pursued a markedly different path through state-backed digital public infrastructure—linking Aadhaar biometric identification, zero-balance Jan Dhan bank accounts, and the Unified Payments Interface (UPI). By making account-to-account transfers practically free and fully interoperable across banks and third-party apps, UPI turned digital merchant payments into everyday habit even among urban vegetable vendors and auto-rickshaw drivers (Demirgüç-Kunt et al., 2022). However, India’s reliance on bank-linked smartphone apps meant that elderly rural residents without reliable mobile data or smartphone literacy still depended heavily on business correspondent kiosks to withdraw cash.',
          'Bangladesh occupies an instructive middle ground. Its bank-led rulebook avoided systemic deposit risk and preserved trust during periods of financial turbulence, while universal USSD compatibility kept feature-phone users—the core demographic in rural unions—plugged into the network. At the same time, Bangladesh’s delayed rollout of wallet-to-wallet interoperability and persistently high cash-out fees show how a competitive oligopoly without open public rails can leave low-income users paying steep tolls whenever they move funds between providers or convert digital balances back into cash. Figure 5 benchmarks Bangladesh’s adult account ownership and active digital payment usage against India, Kenya, and the South Asian regional average.',
        ],
        chart: {
          id: 'chart-2',
          number: 'Figure 5',
          title: 'Adult Financial Account Ownership vs. Digital Payment Usage in Peer Markets (% Adults 15+)',
          yAxisLabel: 'Share of Adults (%)',
          primaryLabel: 'Account Ownership (%)',
          secondaryLabel: 'Digital Payment Usage (%)',
          unit: '%',
          points: [
            { label: 'Bangladesh', value: 53, secondaryValue: 45 },
            { label: 'India', value: 78, secondaryValue: 35 },
            { label: 'Kenya', value: 79, secondaryValue: 75 },
            { label: 'South Asia', value: 68, secondaryValue: 34 },
          ],
          sourceNote:
            'Source: World Bank Global Findex Database 2021 benchmarks (Demirgüç-Kunt et al., 2022). Shows how active digital usage in Bangladesh outperforms regional peers relative to baseline account ownership.',
        },
      },
    ],
  },
];
