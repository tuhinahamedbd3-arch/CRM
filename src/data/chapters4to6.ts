import { PaperChapter } from '../types/paper';

export const CHAPTERS_4_TO_6: PaperChapter[] = [
  {
    id: 'chapter-4',
    number: 4,
    title: 'Reaching the Margins: Impact on Excluded Demographics',
    sections: [
      {
        id: 'sec-4-1',
        number: '4.1',
        title: 'Rural Smallholders and Agricultural Value Chains',
        paragraphs: [
          'Rural smallholders historically suffered from a mismatch between seasonal income cycles and rigid banking schedules. Farmers receive lump sums only at harvest—twice or three times a year—yet face continuous expenses for fertilizer, irrigation diesel, hired day labor, and household groceries. Before mobile money became widely accessible at village haats (periodic rural markets), selling paddy or vegetables to regional aggregators meant carrying sizable wads of cash home along poorly lit roads or accepting delayed verbal promises of payment. Carrying cash also exposed rural households to immediate social pressure from neighbors and extended kin to lend out surplus funds, weakening the household’s capacity to preserve seed capital for the next planting season (Dupas & Robinson, 2013).',
          'Field evidence from rural South Asia and East Africa shows that MFS addresses two distinct pain points for farming households. First, it serves as an informal, semi-private vault. Even when farmers do not earn interest on standard mobile wallet balances, keeping three to five thousand taka inside a PIN-protected account creates a psychological and practical boundary—often called mental accounting—that slows impulse spending and protects input savings until sowing begins (Karlan et al., 2016). Second, MFS facilitates timely intra-family remittances that act as agricultural working capital. When a son working in an urban garment factory or construction site sends two thousand taka before Aman rice transplanting, the rural household can purchase urea or hire a power tiller immediately without borrowing from local dadon traders at exploitative implicit interest rates (Lee et al., 2021).',
          'That said, adoption across agricultural value chains remains uneven. Input wholesalers and crop buyers still predominantly settle large bulk trades in physical cash to avoid percentage cash-out deductions, meaning MFS functions mainly as a household remittance and consumption-smoothing layer rather than a full end-to-end agricultural settlement system. Bridging that last mile requires merchant-fee exemptions for certified agri-input dealers and integration with warehouse-receipt financing.',
        ],
      },
      {
        id: 'sec-4-2',
        number: '4.2',
        title: 'Closing the Gender Gap: Women’s Financial Autonomy and Wage Digitization',
        paragraphs: [
          'Gender inequality represents one of the sharpest fault lines in global financial exclusion. According to the Global Findex 2021 survey, women in developing economies remain significantly less likely than men to hold an individual bank account, control household assets, or possess a smartphone registered in their own name (Demirgüç-Kunt et al., 2022; GSMA, 2023). In patriarchal rural settings, physical mobility constraints also limit women’s ability to visit distant sub-district bank branches alone or wait in crowded male-dominated banking halls.',
          'Mobile Financial Services have chipped away at several of these spatial barriers, most visibly through two channels: industrial payroll digitization and maternal/female-targeted social transfers. Bangladesh’s Ready-Made Garment (RMG) sector—employing roughly four million workers, the majority of whom are women from rural districts—provides an instructive natural case. Prior to 2020, most factories paid monthly wages in cash envelopes on the factory floor, a practice that invited security risks on payday and frequently resulted in male relatives or landlords intercepting earnings before workers could budget for themselves. When the COVID-19 pandemic prompted government stimulus loans conditioned on digital wage disbursement, millions of female garment workers received salaries directly into personal bKash, Rocket, or Nagad wallets (Rahman & Akter, 2022).',
          'Longitudinal evaluations suggest that direct digital wage receipts change intra-household bargaining dynamics, though not overnight. Breza et al. (2020) documented that factory workers paid into personal accounts saved more consistently and learned to resist immediate cash handovers compared with peers paid in cash. Similarly, in Kenya, Suri and Jack (2016) linked mobile money access to measurable shifts in women’s occupational choices away from unpaid farm labor toward small retail enterprises. Yet feminist economists rightly caution against romanticizing digital accounts: when a woman’s husband or brother owns the physical SIM card or knows her four-digit PIN, a wallet registered under a female NID can still function as a male-controlled household purse (AFI, 2022). Genuine women’s inclusion therefore depends as much on independent phone ownership and private PIN literacy as on account registration counts.',
        ],
      },
      {
        id: 'sec-4-3',
        number: '4.3',
        title: 'Urban Informal Workers, Rickshaw Pullers, and Domestic Migrants',
        paragraphs: [
          'Rapid urbanization across South Asia has produced a vast floating workforce of rickshaw pullers, street hawkers, domestic helpers, security guards, and seasonal construction laborers. Although these workers live inside major cities surrounded by bank branches and ATMs, they remain practically unbanked because they lack formal employment contracts, utility bills in their own names, or fixed residential leases required for standard commercial banking. Keeping daily earnings in cash inside shared slum tenements or roadside garages leaves them acutely exposed to petty theft and police or local extortion.',
          'For urban informal workers, MFS operates primarily as a low-friction survival corridor connecting city earnings to rural dependents. Instead of paying a courier or taking two unpaid days off work to travel six hours by bus to Rangpur, Barishal, or Kurigram with cash in pocket, a rickshaw puller can deposit spare earnings at a neighborhood agent corner at ten o’clock at night and transfer money home immediately. Lee et al. (2021) demonstrated that encouraging migrant workers to adopt MFS led to larger and more frequent remittances, directly reducing rural household food insecurity without requiring formal employment documentation.',
          'Beyond remittances, smartphone-equipped younger informal workers increasingly use MFS wallets for small recurring obligations—mobile airtime top-ups, prepaid electricity meters in urban tin-shed rentals, and micro-installment repayments to NGOs—gradually building a digital transaction footprint. Even so, daily cash-out habits persist among the lowest-paid urban workers because roadside food stalls, shared-room landlords, and wholesale vegetable carts operate almost exclusively in physical notes.',
        ],
      },
      {
        id: 'sec-4-4',
        number: '4.4',
        title: 'Climate-Vulnerable Communities and Shock-Responsive Social Protection (G2P)',
        paragraphs: [
          'Marginalization in low-lying deltaic countries like Bangladesh is closely intertwined with environmental vulnerability. Coastal belts along Satkhira, Khulna, and Patuakhali face recurring cyclones and salinity intrusion, while northern riverine chars experience annual monsoon erosion. When severe flooding cuts roads and submerges local markets, physical cash distribution by local government offices slows to a crawl and suffers from leakages, informal "cuts" demanded by intermediaries, and hours of waiting in relief lines (Aker et al., 2016).',
          'Digitizing Government-to-Person (G2P) safety-net programs—such as old-age allowances, allowances for widows and destitute women, primary education stipends, and emergency disaster cash grants—into MFS wallets has substantially altered last-mile welfare delivery. During the COVID-19 lockdowns and subsequent flood responses in 2020–2024, direct transfers into verified mobile wallets enabled emergency funds to reach millions of low-income beneficiaries within days rather than months, stripping out intermediate union-level disbursement clerks (Khatun et al., 2021). Recipients reported higher predictability in both timing and exact payout amounts because automated SMS notifications announced the exact taka credited.',
          'At the same time, climate shocks expose the physical fragility of digital infrastructure. Prolonged power blackouts after major cyclones drain mobile phone batteries and knock local telecom towers offline, while submerged roads prevent cash-distribution vans from replenishing rural agent floats right when panicked families attempt to withdraw cash simultaneously. Consequently, G2P digitization strengthens climate resilience only when paired with decentralized solar charging hubs, resilient telecom backhaul, and contingency liquidity lines for rural agents. Figure 6 maps the distinct inclusion mechanisms and practical household outcomes observed across all four excluded groups analyzed above.',
        ],
        diagram: {
          id: 'diagram-4',
          number: 'Figure 6',
          title: 'Four Inclusion Pathways Connecting Marginalized Demographics to Mobile Financial Services',
          kind: 'marginalized-pathways',
          caption: 'Visual breakdown of the primary financial mechanisms and lived inclusion outcomes across rural farmers, low-income women, urban migrants, and climate-affected communities.',
          sourceNote: 'Source: Author’s synthesis of empirical findings from Lee et al. (2021), Breza et al. (2020), and Khatun et al. (2021).',
        },
      },
      {
        id: 'sec-4-5',
        number: '4.5',
        title: 'Comparative Synthesis: Access Versus Active Usage Across Excluded Groups',
        paragraphs: [
          'Pulling together empirical evidence across these four marginalized segments reveals a consistent structural pattern: MFS excels at lowering entry barriers and accelerating inbound transfers, yet struggles to convert one-time recipients into multi-product digital savers and payers. Table 3 synthesizes adoption drivers, dominant use cases, and persistent behavioral bottlenecks across the four excluded groups examined in this chapter, while Figure 7 compares estimated account ownership against sustained active digital usage across urban and marginalized rural cohorts.',
          'Notice how sharply the gap widens once one moves from "receiving money" to "transacting digitally beyond cash-out." For social-safety-net beneficiaries and rural women, registered ownership has surged thanks to G2P mandates and e-KYC drives, yet ongoing independent usage lags behind urban male users because of device sharing, fee sensitivity, and sparse rural merchant acceptance.',
        ],
        table: {
          id: 'table-3',
          number: 'Table 3',
          title: 'Comparative Inclusion Profile Across Key Marginalized Population Segments',
          headers: [
            'Marginalized Segment',
            'Primary Entry Driver',
            'Dominant MFS Use Case',
            'Primary Inclusion Gain',
            'Persistent Friction / Limitation',
          ],
          rows: [
            [
              'Rural Smallholder Farmers',
              'Inbound family remittances; harvest market exposure',
              'P2P receipt, seasonal liquidity holding, airtime',
              'Reduced borrowing from informal moneylenders',
              'Cash-heavy crop buyers; agent float exhaustion',
            ],
            [
              'Low-Income Women (RMG & Rural)',
              'Factory payroll digitization; female G2P stipends',
              'Wage receipt, household transfer, school fees',
              'Greater privacy and bargaining control over income',
              'Shared family phones; male proxy PIN operation',
            ],
            [
              'Urban Informal Workers & Migrants',
              'Need to remit safely without travel loss',
              'Frequent small P2P remittances; utility top-ups',
              'Saved travel fares and zero transit theft risk',
              'High percentage cost on frequent small cash-outs',
            ],
            [
              'Climate-Vulnerable & G2P Recipients',
              'Government allowance enrollment & disaster aid',
              'G2P stipend receipt & post-shock kin support',
              'Lower leakage and faster emergency payout delivery',
              'Post-cyclone network outages; travel to distant agents',
            ],
          ],
          sourceNote:
            'Source: Author’s analytical synthesis compiled from Khatun et al. (2021), Lee et al. (2021), Rahman & Akter (2022), and GSMA (2024).',
        },
        chart: {
          id: 'chart-3',
          number: 'Figure 7',
          title: 'Estimated Account Ownership vs. Independent Active Usage Beyond Cash-Out (%)',
          yAxisLabel: 'Share of Segment (%)',
          primaryLabel: 'Registered Wallet Ownership (%)',
          secondaryLabel: 'Independent Monthly Digital Usage (%)',
          unit: '%',
          points: [
            { label: 'Urban Male Workers', value: 84, secondaryValue: 61 },
            { label: 'Female RMG Workers', value: 78, secondaryValue: 44 },
            { label: 'Rural Smallholders', value: 66, secondaryValue: 29 },
            { label: 'Rural Low-Income Women', value: 52, secondaryValue: 19 },
            { label: 'Elderly G2P Recipients', value: 71, secondaryValue: 14 },
          ],
          sourceNote:
            'Source: Indicative synthesis derived from InterMedia FII Wave 6, Global Findex (2021), and CPD survey benchmarks (Khatun et al., 2021). Figures represent illustrative segment-level patterns rather than a single national census.',
        },
      },
      {
        id: 'sec-4-6',
        number: '4.6',
        title: 'Petty Trade, Micro-Entrepreneurs, and the Rural Non-Farm Economy',
        paragraphs: [
          'Financial inclusion discussions frequently center on agriculture or salaried factory work, overlooking the sprawling rural non-farm sector that employs nearly half of rural households across developing Asia. Village tailors, roadside tea-stall operators, mobile mechanics, and female poultry rearers operate micro-enterprises with razor-thin working-capital margins. Historically, restocking inventory meant traveling to a district wholesale market with rolled banknotes tucked inside a belt—or buying goods on informal supplier credit that carried steep implicit markups (Zaman, 2013).',
          'MFS wallets have quietly reshaped supplier-to-retailer settlement in these semi-urban corridors. A village pharmacy or cosmetics seller can now order two cartons of stock from a regional distributor via phone call, settle the invoice through a merchant wallet transfer in seconds, and receive delivery on the afternoon local bus without closing the shop for half a day. In addition, the steady accumulation of digital incoming payments from retail customers—especially around Eid festivals and winter harvest fairs—creates a verifiable transaction trail that traditional collateral-based lenders never saw.',
          'Some early field pilots indicate that micro-merchants who routinely accept digital payments manage working-capital turnover more smoothly than cash-only peers, partly because separated digital balances are less likely to be absorbed into day-to-day household grocery spending (Dupas & Robinson, 2013). Still, margin compression remains a real hurdle: when a small shop operates on a three to five percent net retail margin, absorbing even a one percent merchant fee on digital sales discourages full cashless transition unless customers themselves demand QR checkout.',
        ],
      },
    ],
  },
  {
    id: 'chapter-5',
    number: 5,
    title: 'Structural Barriers, Risks, and Critical Limitations',
    sections: [
      {
        id: 'sec-5-1',
        number: '5.1',
        title: 'Digital and Financial Literacy Deficits Among First-Generation Users',
        paragraphs: [
          'A persistent blind spot in celebratory fintech writing is the assumption that possessing a mobile phone implies possessing digital fluency. For millions of first-generation MFS users with limited formal schooling, navigating USSD session timeouts—where a user has roughly twenty to thirty seconds to read an English prompt, enter an eleven-digit recipient phone number, type an amount, and confirm a PIN—creates acute anxiety (Haque & Rahman, 2023). One mistyped digit can route scarce household cash to an unknown stranger, and reversing an accidental P2P transfer through customer service is slow and uncertain.',
          'Because of this cognitive barrier, many marginalized users adopt what practitioners term "assisted usage": they hand their unlocked phone—or worse, verbally recite their secret PIN—to a neighborhood shopkeeper agent or younger relative to execute the transaction on their behalf (InterMedia, 2020). While agent assistance solves the immediate usability hurdle, it undermines two foundational pillars of financial inclusion: privacy and security. A user who cannot independently verify her own account balance or read an SMS receipt remains vulnerable to unauthorized deductions, hidden informal surcharges, and social dependency.',
        ],
      },
      {
        id: 'sec-5-2',
        number: '5.2',
        title: 'Gendered Phone Ownership, Intra-Household Control, and Social Norms',
        paragraphs: [
          'Technology does not enter a vacuum; it settles onto existing power hierarchies within households and communities. According to GSMA’s Mobile Gender Gap data, women across South Asia remain roughly fifteen to thirty percent less likely than men to own a mobile handset—and the gap is substantially wider for internet-enabled smartphones capable of running visual Bengali-language MFS apps (GSMA, 2023). In lower-income rural families, one shared feature phone often circulates among parents and children, typically registered under the male household head’s National Identity Card.',
          'Even when government stipend rules mandate that accounts be opened in a female beneficiary’s name, practical control often drifts back toward male relatives. Interviews documented in policy assessments by the Centre for Policy Dialogue highlight cases where rural agents themselves discourage female customers from lingering near crowded tea-stall kiosks due to local norms of purdah and public modesty, prompting women to send husbands or sons with their SIM card and PIN to collect cash (Khatun et al., 2021). Unless providers invest in female agent recruitment and private transaction booths, cultural friction will continue to blunt MFS’s promise for rural women. Figure 8 illustrates how this gender gap widens sharply across successive stages from basic phone access to autonomous wallet control.',
        ],
        chart: {
          id: 'chart-4',
          number: 'Figure 8',
          title: 'Bangladesh Gender Gap Funnel: From Phone Ownership to Independent MFS Control (%)',
          yAxisLabel: 'Adult Share (%)',
          primaryLabel: 'Men (%)',
          secondaryLabel: 'Women (%)',
          unit: '%',
          points: [
            { label: 'Own Phone', value: 86, secondaryValue: 61 },
            { label: 'Smartphone', value: 44, secondaryValue: 27 },
            { label: 'MFS Account', value: 63, secondaryValue: 43 },
            { label: 'Self-Operated', value: 54, secondaryValue: 26 },
          ],
          sourceNote:
            'Source: Indicative synthesis grounded in GSMA Mobile Gender Gap Report (2023), InterMedia FII Bangladesh Wave 6 (2020), and CPD field findings (Khatun et al., 2021).',
        },
      },
      {
        id: 'sec-5-3',
        number: '5.3',
        title: 'Transaction Fee Regressivity, Liquidity Bottlenecks, and Network Gaps',
        paragraphs: [
          'Cost structure represents perhaps the most tangible economic critique of commercial MFS ecosystems. While cash-in deposits and basic P2P transfers carry zero or negligible charges on several platforms, withdrawing physical cash—the step almost every marginalized household must perform to pay local bazaars—typically incurs a fee ranging between 1.40% and 1.85% of the withdrawn sum (or roughly BDT 14 to BDT 18.50 per thousand taka), alongside occasional minimum flat fees on micro-transfers (Khatun et al., 2021).',
          'For an affluent urban professional paying merchants via QR codes, cash-out charges rarely matter. For a day laborer withdrawing five hundred taka twice a week to buy rice and lentils, however, paying nearly two percent on every withdrawal functions as a regressive tax on poverty—far higher than the zero-fee ATM access enjoyed by salaried commercial bank customers. Worse still, when remote rural agents run low on physical cash float during harvest festivals or G2P payout weeks, field surveys record instances of agents rationing cash or demanding an unauthorized extra ten or twenty taka "tip" from elderly or illiterate recipients.',
          'Table 4 breaks down the effective economic cost burden across different transaction sizes and channels, illustrating why cash-out charges disproportionately penalize ultra-poor micro-transactions compared with formal bank cards or salaried transfers.',
        ],
        table: {
          id: 'table-4',
          number: 'Table 4',
          title: 'Illustrative Cost Burden of Typical MFS Cash-Out Fees Across User Income Profiles',
          headers: [
            'User Profile',
            'Typical Monthly Income / Receipt',
            'Avg. Cash-Out Frequency & Size',
            'Effective Fee Rate (%)',
            'Annualized Fee Drain (BDT)',
          ],
          rows: [
            [
              'Elderly G2P Stipend Recipient',
              'BDT 600–1,000 / month',
              '1× / month (full withdrawal)',
              '0.0%–1.85%*',
              'BDT 0–222 (higher if unsubsidized)',
            ],
            [
              'Urban Day Laborer / Migrant',
              'BDT 12,000 / month',
              '4× / month (BDT 2,000 each)',
              '1.50%–1.85%',
              'BDT 1,440–1,776',
            ],
            [
              'Female RMG Factory Worker',
              'BDT 13,500 / month',
              '2× / month (BDT 5,500 each)',
              '1.45%–1.85%',
              'BDT 1,914–2,442',
            ],
            [
              'Salaried Urban Bank Customer',
              'BDT 45,000+ / month',
              'Own-bank ATM + QR P2M',
              '0.00%–0.20%',
              'BDT 0–400',
            ],
          ],
          sourceNote:
            'Source: Author’s calculation using standard published MFS USSD/app cash-out schedules in Bangladesh (2024–2025). *Note: Selected G2P programs subsidize cash-out fees at source, though unauthorized agent surcharges occasionally persist.',
        },
      },
      {
        id: 'sec-5-4',
        number: '5.4',
        title: 'Fraud, Social Engineering, and Weak Consumer Recourse',
        paragraphs: [
          'As mobile money balances grew, so did organized financial crime targeting inexperienced users. Unlike traditional bank robbery or card skimming, MFS fraud overwhelmingly relies on social engineering—exploiting trust, fear, and unfamiliarity with automated system rules (CGAP, 2021; McKee et al., 2015). Common schemes include fraudsters impersonating MFS helpline officers or local school headmasters, sending spoofed SMS messages claiming an accidental deposit was made, or warning elderly allowance recipients that their account will be blocked unless they read back a one-time verification code (OTP).',
          'In communities where a single scam can wipe out two months of household food money, fear of fraud triggers a chilling effect that extends far beyond direct victims. Once two or three families in a village lose money to a "helpline" phone scam, neighbors hesitate to keep savings inside digital wallets, reverting to immediate cash withdrawals or physical hoarding. Compounding the problem is asymmetrical consumer liability: providers routinely disclaim responsibility whenever a customer unknowingly shares an OTP or PIN, while formal grievance-redressal call centers impose long wait times and complex documentation demands that intimidate low-income victims. Figure 9 illustrates the practical four-step chain through which social-engineering scams erode village trust.',
        ],
        diagram: {
          id: 'diagram-5',
          number: 'Figure 9',
          title: 'Practical Anatomy of MFS Social-Engineering Fraud & Trust Erosion Among First-Time Users',
          kind: 'fraud-lifecycle',
          caption: 'Step-by-step visualization showing how fake helpline calls extract OTP/PIN codes, drain household savings, and deter community adoption.',
          sourceNote: 'Source: Author’s practical schematic adapted from CGAP consumer protection studies (2021) and McKee et al. (2015).',
        },
      },
      {
        id: 'sec-5-5',
        number: '5.5',
        title: 'Digital Nano-Credit and Emerging Over-Indebtedness Risks',
        paragraphs: [
          'A newer layer of risk has emerged as MFS platforms partner with commercial banks to disburse instant, collateral-free digital nano-loans directly inside mobile wallet applications. Because algorithmic credit scoring relies on airtime recharge patterns, transaction frequency, and wallet tenure rather than physical asset appraisals, eligible users can receive small loans within minutes. For a street vendor needing immediate cash to replace a broken cart wheel or cover a sudden clinic fee, fast liquidity looks undeniably helpful.',
          'Yet critical scholarship warns that frictionless borrowing can slide rapidly into chronic debt cycling among financially stressed households (Bateman et al., 2019; McKee et al., 2015). Short repayment windows—often thirty to ninety days—coupled with processing fees and automated balance sweeps leave little breathing room when seasonal demand drops. Unlike community-based microfinance groups where field officers sometimes reschedule installments after a flood or family illness, automated credit-scoring engines trigger instant penalties and digital blacklisting. Without transparent annualized percentage rate (APR) disclosures in simple Bengali and sensible cooling-off rules, digital credit risks transforming financial inclusion from a protective ladder into a high-velocity debt trap.',
        ],
      },
    ],
  },
  {
    id: 'chapter-6',
    number: 6,
    title: 'Conclusion, Policy Implications, and Strategic Recommendations',
    sections: [
      {
        id: 'sec-6-1',
        number: '6.1',
        title: 'Synthesis of Findings',
        paragraphs: [
          'Returning to the central question posed at the outset—whether Mobile Financial Services genuinely bring marginalized populations under financial inclusion—the evidence reviewed across this paper points to a qualified, structural affirmative. MFS has accomplished what decades of brick-and-mortar branch banking failed to achieve: it collapsed physical distance to formal payment infrastructure, lowered domestic remittance costs for millions of migrant workers, accelerated G2P welfare payouts during crises, and placed personal financial accounts into the hands of rural smallholders and female industrial workers.',
          'At the same time, evaluating MFS through Amartya Sen’s Capability Approach exposes a clear divide between nominal access and substantive financial capability. Counting over two hundred million registered wallets cannot conceal the reality that a large share of marginalized users remain trapped at the shallowest rung of inclusion—receiving cash digitally only to convert it back into physical banknotes minutes later at a steep percentage fee. Structural barriers of literacy, gendered phone ownership, agent float shortages, and social-engineering fraud continue to restrict who truly exercises independent financial control. Figure 10 summarizes how these five structural barriers correspond directly to the targeted regulatory and design remedies recommended below.',
        ],
        diagram: {
          id: 'diagram-6',
          number: 'Figure 10',
          title: 'Diagnostic Matrix: Mapping Chapter 5 Structural Barriers to Chapter 6 Policy Remedies',
          kind: 'barriers-to-policy',
          caption: 'Direct alignment between key exclusion bottlenecks—literacy, gender norms, fee regressivity, OTP scams, and nano-debt—and actionable policy interventions.',
          sourceNote: 'Source: Author’s policy synthesis drawing on Bangladesh Bank (2022), CGAP (2021), and AFI (2022).',
        },
      },
      {
        id: 'sec-6-2',
        number: '6.2',
        title: 'Recommendations for Regulators and Central Banks',
        paragraphs: [
          'Closing the gap between access and meaningful usage requires deliberate public policy rather than waiting passively for market competition alone. First, central banks should enforce seamless, low-cost interoperability across competing MFS providers and commercial banks through unified platforms such as Bangladesh’s Binimoy (IDTP), eliminating punitive off-net transfer fees that penalize poor consumers simply because their rural relatives use a different provider’s agent network (Bangladesh Bank, 2022).',
          'Second, regulators should introduce progressive, tiered fee relief for low-value micro-transactions—for instance, mandating fee-free monthly cash-out allowances up to a modest subsistence threshold (such as BDT 2,000 per month) for verified G2P beneficiaries and lowest-tier e-KYC wallets, funded through cross-subsidies on high-value commercial P2M and corporate settlements. Third, consumer protection statutes must evolve beyond narrow "PIN-secrecy" disclaimers toward clear shared-liability rules, rapid clawback protocols for reported fraud within a defined time window, and mandatory bilingual SMS alerts written in plain vernacular language rather than dense financial jargon (CGAP, 2021).',
        ],
      },
      {
        id: 'sec-6-3',
        number: '6.3',
        title: 'Recommendations for MFS Providers and Development Stakeholders',
        paragraphs: [
          'Service providers and NGOs also hold practical levers to make mobile wallets genuinely usable for marginalized citizens. Interface design must move beyond text-heavy English USSD menus toward interactive voice-response (IVR) prompts in regional dialects, icon-driven vernacular smartphone interfaces, and built-in visual recipient name verification prior to PIN confirmation so low-literacy users can avoid costly misdirected transfers (Haque & Rahman, 2023).',
          'On the distribution side, expanding the share of trained female CICO agents—particularly near rural health clinics, garment-worker dormitories, and village markets—can dramatically lower cultural barriers for women who currently rely on male intermediaries (AFI, 2022). Providers should likewise strengthen agent liquidity management in climate-vulnerable char and coastal belts through predictive float forecasting ahead of G2P payout dates and harvest festivals, paired with community-level digital literacy workshops led in partnership with microfinance field officers and local schools.',
        ],
      },
      {
        id: 'sec-6-4',
        number: '6.4',
        title: 'Limitations of the Study and Directions for Future Research',
        paragraphs: [
          'As a secondary-data synthesis and policy review, this term paper carries inherent methodological boundaries. Relying on published central bank aggregates, Global Findex waves, and third-party field surveys limits the analysis’s ability to capture real-time micro-level variations in agent overcharging or post-2024 digital nano-credit repayment distress across specific sub-districts. Moreover, rapid shifts in smartphone affordability and AI-assisted voice scams mean that user risk profiles evolve faster than multi-year academic publication cycles.',
          'Future empirical research would benefit from mixed-methods longitudinal household tracking—such as deploying the field survey module outlined in Appendix B—across climate-exposed coastal unions and peri-urban garment belts to measure whether newly digitized women retain independent PIN control three to five years after initial payroll onboarding, and whether digital nano-credit deepens productive resilience or replicates the over-indebtedness risks seen in earlier microcredit cycles.',
        ],
      },
    ],
  },
];
