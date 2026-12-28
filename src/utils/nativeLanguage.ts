export interface NativeLanguageResolution {
  /** Uppercase label for CRM Portfolio & Offline DOCX Forms (e.g. "PERSIAN", "BENGALI", "ARABIC") */
  upper: string;
  /** Title Case primary label for Online Portal Dropdowns (e.g. "Persian", "Bengali", "Arabic") */
  primary: string;
  /** Ordered candidates for portal dropdown/radio matching */
  candidates: string[];
  /** True if resolved from country/nationality/region data rather than fallback */
  matched: boolean;
}

interface LanguageRule {
  pattern: RegExp;
  primary: string;
  candidates: string[];
}

/**
 * Country / Nationality / Region -> Native Language rules.
 * - Single official native language country -> that exact official language.
 * - Multiple official / national languages -> the single most common native language first,
 *   with secondary co-official languages in `candidates` for portal dropdown matching.
 *
 * Order matters: longer/specific names and explicit disambiguations come before shorter substrings.
 */
const NATIVE_LANGUAGE_RULES: LanguageRule[] = [
  // Multi-word / disambiguated African, Asian & Caribbean states first
  { pattern: /\bpapua\s*new\s*guinea\b|\bpng\b/i, primary: 'English', candidates: ['English', 'Tok Pisin'] },
  { pattern: /\bequatorial\s*guinea\b|\bgnq\b/i, primary: 'Spanish', candidates: ['Spanish', 'French', 'Portuguese'] },
  { pattern: /\bguinea[\s-]*bissau\b|\bgnb\b/i, primary: 'Portuguese', candidates: ['Portuguese'] },
  { pattern: /\bcabo\s*verde\b|\bcape\s*verde\b|\bcpv\b/i, primary: 'Portuguese', candidates: ['Portuguese'] },
  { pattern: /\bsao\s*tome\b|\bstp\b/i, primary: 'Portuguese', candidates: ['Portuguese'] },
  { pattern: /\btimor[\s-]*leste\b|\beast\s*timor\b|\btls\b/i, primary: 'Portuguese', candidates: ['Portuguese', 'Tetum'] },
  { pattern: /\bsouth\s*africa\b|\bsouth\s*african\b|\bzaf\b|\bjohannesburg\b|\bcape\s*town\b|\bpretoria\b|\bdurban\b/i, primary: 'Zulu', candidates: ['Zulu', 'English', 'Xhosa', 'Afrikaans'] },
  { pattern: /\bsouth\s*sudan\b|\bssd\b|\bjuba\b/i, primary: 'English', candidates: ['English', 'Arabic'] },
  { pattern: /\bsierra\s*leone\b|\bsle\b|\bfreetown\b/i, primary: 'English', candidates: ['English', 'Krio'] },
  { pattern: /\bsri\s*lank(?:a|an)\b|\blka\b|\bcolombo\b|\bkandy\b|\bgalle\b/i, primary: 'Sinhala', candidates: ['Sinhala', 'Tamil', 'English'] },
  { pattern: /\bcentral\s*african\b|\bcaf\b|\bbangui\b/i, primary: 'French', candidates: ['French', 'Sango'] },
  { pattern: /\bivory\s*coast\b|\bcote\s*d['’]?ivoire\b|\bivorian\b|\bciv\b|\babidjan\b|\byamoussoukro\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /\bburkina\s*faso\b|\bburkinabe\b|\bbfa\b|\bouagadougou\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /\bdr\s*congo\b|\bdemocratic\s*republic\s*of\s*(?:the\s*)?congo\b|\brepublic\s*of\s*(?:the\s*)?congo\b|\bcongo(?:lese)?\b|\bcod\b|\bcog\b|\bkinshasa\b|\bbrazzaville\b/i, primary: 'French', candidates: ['French', 'Lingala', 'Swahili'] },
  { pattern: /\bkyrgyz(?:stan|stani)?\b|\bkyrgyz\s*republic\b|\bkgz\b|\bbishkek\b|\bosh\b/i, primary: 'Kyrgyz', candidates: ['Kyrgyz', 'Russian', 'English'] },
  { pattern: /\bdominican\s*republic\b|\bdominican\b|\bdom\b|\bsanto\s*domingo\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /\bcosta\s*rica(?:n)?\b|\bcri\b|\bsan\s*jose\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /\bel\s*salvador\b|\bsalvadoran\b|\bslv\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /\bpuerto\s*ric(?:o|an)\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /\bnew\s*zealand(?:er)?\b|\bnzl\b|\bauckland\b|\bwellington\b/i, primary: 'English', candidates: ['English', 'Maori'] },
  { pattern: /\bunited\s*kingdom\b|\bbritish\b|\bengland\b|\bscotland\b|\bwales\b|\bgbr\b|\blondon\b|\bmanchester\b|\bbirmingham\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /\bunited\s*states\b|\bamerican\b|\busa\b|\bnew\s*york\b|\blos\s*angeles\b|\bchicago\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /\bsaudi\s*arabia\b|\bsaudi\b|\bsau\b|\briyadh\b|\bjeddah\b|\bmecca\b|\bmadina\b|\bdammam\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /\bunited\s*arab\s*emirates\b|\bemirati\b|\buae\b|\bare\b|\bdubai\b|\babu\s*dhabi\b|\bsharjah\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /\bhong\s*kong\b|\bhkg\b|\bmacau\b|\bmacao\b|\btaiwan(?:ese)?\b|\btwn\b|\btaipei\b/i, primary: 'Chinese', candidates: ['Chinese', 'Mandarin', 'Cantonese'] },
  { pattern: /\bsouth\s*korea(?:n)?\b|\bnorth\s*korea(?:n)?\b|\bkorea(?:n)?\b|\bkor\b|\bprk\b|\bseoul\b|\bbusan\b|\bincheon\b|\bpyongyang\b/i, primary: 'Korean', candidates: ['Korean', 'English'] },
  { pattern: /\bnorth\s*macedonia\b|\bmacedonia(?:n)?\b|\bmkd\b|\bskopje\b/i, primary: 'Macedonian', candidates: ['Macedonian', 'Albanian'] },
  { pattern: /\bbosnia(?:\s*and\s*herzegovina)?\b|\bbosnian\b|\bbih\b|\bsarajevo\b/i, primary: 'Bosnian', candidates: ['Bosnian', 'Croatian', 'Serbian'] },
  { pattern: /\bczech\s*republic\b|\bczechia\b|\bczech\b|\bcze\b|\bprague\b/i, primary: 'Czech', candidates: ['Czech', 'English'] },

  // South Asia
  { pattern: /bangladesh(?:i)?|\bbgd\b|\bdhaka\b|\bchattogram\b|\bchittagong\b|\bsylhet\b|\brajshahi\b|\bkhulna\b|\bbarishal\b|\bbarisal\b|\brangpur\b|\bmymensingh\b|\bcomilla\b|\bcumilla\b|\bnarayanganj\b|\bgazipur\b|\bbogra\b/i, primary: 'Bengali', candidates: ['Bengali', 'Bangla', 'English'] },
  { pattern: /pakistan(?:i)?|\bpak\b|\bislamabad\b|\bkarachi\b|\blahore\b|\brawalpindi\b|\bfaisalabad\b|\bmultan\b|\bpeshawar\b|\bquetta\b|\bsialkot\b|\bgujranwala\b|\bpunjab\b/i, primary: 'Urdu', candidates: ['Urdu', 'English'] },
  { pattern: /afghan(?:istan)?|\bafg\b|\bkabul\b|\bherat\b|\bkandahar\b|\bmazar\b|\bjalalabad\b/i, primary: 'Pashto', candidates: ['Pashto', 'Dari', 'Persian', 'English'] },
  { pattern: /indonesia(?:n)?|\bidn\b|\bjakarta\b|\bsurabaya\b|\bbandung\b|\bmedan\b|\byogyakarta\b|\bbali\b/i, primary: 'Indonesian', candidates: ['Indonesian', 'English'] },
  { pattern: /\bindia(?:n)?\b|\bind\b|\bnew\s*delhi\b|\bdelhi\b|\bmumbai\b|\bbangalore\b|\bbengaluru\b|\bchennai\b|\bhyderabad\b|\bkolkata\b|\bpune\b|\bahmedabad\b|\bjaipur\b|\blucknow\b/i, primary: 'Hindi', candidates: ['Hindi', 'English'] },
  { pattern: /nepal(?:i|ese)?|\bnpl\b|\bkathmandu\b|\bpokhara\b|\blalitpur\b|\bbiratnagar\b/i, primary: 'Nepali', candidates: ['Nepali', 'English'] },
  { pattern: /maldiv(?:es|ian)|\bmdv\b|\bmale\b/i, primary: 'Dhivehi', candidates: ['Dhivehi', 'English'] },
  { pattern: /bhutan(?:ese)?|\bbtn\b|\bthimphu\b/i, primary: 'Dzongkha', candidates: ['Dzongkha', 'English'] },

  // Middle East & North Africa
  { pattern: /\biran(?:ian)?\b|\bpersia(?:n)?\b|\birn\b|\btehran\b|\bsari\b|\bmazandaran\b|\bzanjan\b|\bmashhad\b|\bisfahan\b|\bshiraz\b|\btabriz\b|\bahvaz\b|\bqom\b|\bkaraj\b|\bkerman\b|\brasht\b/i, primary: 'Persian', candidates: ['Persian', 'Farsi', 'English'] },
  { pattern: /\bturkey\b|\bturkiye\b|\bturkish\b|\btur\b|\bankara\b|\bistanbul\b|\bizmir\b|\bbursa\b|\bantalya\b|\badana\b|\bkonya\b/i, primary: 'Turkish', candidates: ['Turkish', 'English'] },
  { pattern: /\bisrael(?:i)?\b|\bisr\b|\btel\s*aviv\b|\bhaifa\b|\bjerusalem\b/i, primary: 'Hebrew', candidates: ['Hebrew', 'Arabic', 'English'] },
  { pattern: /morocc(?:o|an)|\bmaroc(?:aine?)?\b|\bmar\b|\bsettat\b|\bcasablanca\b|\brabat\b|\bfes\b|\bfez\b|\bmarrake?ch\b|\btangier\b|\bagadir\b|\bmeknes\b|\boujda\b/i, primary: 'Arabic', candidates: ['Arabic', 'French', 'English'] },
  { pattern: /libya(?:n)?|\blby\b|\btripoli\b|\bbenghazi\b|\bmisrata\b|\bzawiya\b|\bsebha\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /egypt(?:ian)?|\begy\b|\bcairo\b|\balexandria\b|\bgiza\b|\bmansoura\b|\btanta\b|\baswan\b|\bluxor\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /yemen(?:i|ite)?|\byem\b|\bsanaa\b|\baden\b|\btaiz\b|\bhodeidah\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /sudan(?:ese)?|\bsdn\b|\bkhartoum\b|\bomdurman\b|\bport\s*sudan\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /algeria(?:n)?|\bdza\b|\balgiers\b|\boran\b|\bconstantine\b/i, primary: 'Arabic', candidates: ['Arabic', 'French', 'English'] },
  { pattern: /tunisia(?:n)?|\btun\b|\btunis\b|\bsfax\b|\bsousse\b/i, primary: 'Arabic', candidates: ['Arabic', 'French', 'English'] },
  { pattern: /iraq(?:i)?|\birq\b|\bbaghdad\b|\bbasra\b|\bmosul\b|\berbil\b/i, primary: 'Arabic', candidates: ['Arabic', 'Kurdish', 'English'] },
  { pattern: /jordan(?:ian)?|\bjor\b|\bamman\b|\birbid\b|\bzarqa\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /syria(?:n)?|\bsyr\b|\bdamascus\b|\baleppo\b|\bhoms\b|\blatakia\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /\boman(?:i)?\b|\bomn\b|\bmuscat\b|\bsalalah\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /qatar(?:i)?|\bqat\b|\bdoha\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /bahrain(?:i)?|\bbhr\b|\bmanama\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /kuwait(?:i)?|\bkwt\b|\bkuwait\s*city\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /leban(?:on|ese)|\blbn\b|\bbeirut\b/i, primary: 'Arabic', candidates: ['Arabic', 'French', 'English'] },
  { pattern: /palestin(?:e|ian)|\bpse\b|\bramallah\b|\bgaza\b|\bnablus\b|\bhebron\b/i, primary: 'Arabic', candidates: ['Arabic', 'English'] },
  { pattern: /mauritania(?:n)?|\bmrt\b|\bnouakchott\b/i, primary: 'Arabic', candidates: ['Arabic', 'French'] },
  { pattern: /djibouti(?:an)?|\bdji\b/i, primary: 'Arabic', candidates: ['Arabic', 'French'] },
  { pattern: /comoros|comorian|\bcom\b|\bmoroni\b/i, primary: 'Comorian', candidates: ['Comorian', 'Arabic', 'French'] },

  // Central Asia, Caucasus & Eastern Europe
  { pattern: /uzbek(?:istan)?|\buzb\b|\btashkent\b|\bsamarkand\b|\bbukhara\b|\bandijan\b|\bnamangan\b/i, primary: 'Uzbek', candidates: ['Uzbek', 'Russian', 'English'] },
  { pattern: /kazakh(?:stan|stani)?|\bkaz\b|\balmaty\b|\bastana\b|\bshymkent\b|\bkaraganda\b/i, primary: 'Kazakh', candidates: ['Kazakh', 'Russian', 'English'] },
  { pattern: /tajik(?:istan)?|\btjk\b|\bdushanbe\b|\bkhujand\b/i, primary: 'Tajik', candidates: ['Tajik', 'Russian', 'Persian'] },
  { pattern: /turkmen(?:istan)?|\btkm\b|\bashgabat\b/i, primary: 'Turkmen', candidates: ['Turkmen', 'Russian'] },
  { pattern: /azerbaijan(?:i)?|\baze\b|\bbaku\b|\bganja\b/i, primary: 'Azerbaijani', candidates: ['Azerbaijani', 'Russian'] },
  { pattern: /\bgeorgia(?:n)?\b|\bgeo\b|\btbilisi\b|\bbatumi\b/i, primary: 'Georgian', candidates: ['Georgian', 'Russian', 'English'] },
  { pattern: /armenia(?:n)?|\barm\b|\byerevan\b/i, primary: 'Armenian', candidates: ['Armenian', 'Russian'] },
  { pattern: /russia(?:n)?|\brus\b|\bmoscow\b|\bsaint\s*petersburg\b|\bkazan\b|\bnovosibirsk\b|\byekaterinburg\b/i, primary: 'Russian', candidates: ['Russian', 'English'] },
  { pattern: /belarus(?:ian)?|\bblr\b|\bminsk\b/i, primary: 'Russian', candidates: ['Russian', 'Belarusian'] },
  { pattern: /ukrain(?:e|ian)|\bukr\b|\bkyiv\b|\bkiev\b|\bkharkiv\b|\bodessa\b|\blviv\b/i, primary: 'Ukrainian', candidates: ['Ukrainian', 'Russian', 'English'] },

  // East & Southeast Asia
  { pattern: /malaysia(?:n)?|\bmys\b|\bkuala\s*lumpur\b|\bpenang\b|\bjohor\b|\bmalacca\b/i, primary: 'Malay', candidates: ['Malay', 'English', 'Chinese'] },
  { pattern: /singapore(?:an)?|\bsgp\b/i, primary: 'English', candidates: ['English', 'Chinese', 'Malay', 'Tamil'] },
  { pattern: /brunei(?:an)?|\bbrn\b|\bbandar\s*seri\b/i, primary: 'Malay', candidates: ['Malay', 'English'] },
  { pattern: /philippin(?:es|e)|filipino|\bphl\b|\bmanila\b|\bcebu\b|\bdavao\b|\bquezon\b/i, primary: 'Filipino', candidates: ['Filipino', 'Tagalog', 'English'] },
  { pattern: /vietnam(?:ese)?|\bvnm\b|\bhanoi\b|\bho\s*chi\s*minh\b|\bsaigon\b|\bda\s*nang\b|\bhaiphong\b/i, primary: 'Vietnamese', candidates: ['Vietnamese', 'English'] },
  { pattern: /thailand|\bthai\b|\btha\b|\bbangkok\b|\bchiang\s*mai\b|\bphuket\b|\bpattaya\b/i, primary: 'Thai', candidates: ['Thai', 'English'] },
  { pattern: /myanmar|burma|burmese|\bmmr\b|\byangon\b|\bmandalay\b|\bnaypyidaw\b/i, primary: 'Burmese', candidates: ['Burmese', 'English'] },
  { pattern: /cambodia(?:n)?|\bkhmer\b|\bkhm\b|\bphnom\s*penh\b|\bsiem\s*reap\b/i, primary: 'Khmer', candidates: ['Khmer', 'English'] },
  { pattern: /\blaos\b|\blao(?:tian)?\b|\blao\b|\bvientiane\b/i, primary: 'Lao', candidates: ['Lao', 'English'] },
  { pattern: /mongolia(?:n)?|\bmng\b|\bulaanbaatar\b/i, primary: 'Mongolian', candidates: ['Mongolian', 'English'] },
  { pattern: /japan(?:ese)?|\bjpn\b|\btokyo\b|\bosaka\b|\bkyoto\b|\byokohama\b|\bnagoya\b/i, primary: 'Japanese', candidates: ['Japanese', 'English'] },
  { pattern: /\bchina\b|\bchinese\b|\bchn\b|\bbeijing\b|\bshanghai\b|\bguangzhou\b|\bshenzhen\b|\bhangzhou\b|\bchengdu\b|\bwuhan\b|\bnanjing\b|\bxi['’]?an\b/i, primary: 'Chinese', candidates: ['Chinese', 'Mandarin'] },

  // Sub-Saharan Africa
  { pattern: /tanzania(?:n)?|\btza\b|\bdar\s*es\s*salaam\b|\bdodoma\b|\bmwanza\b|\barusha\b|\bzanzibar\b/i, primary: 'Swahili', candidates: ['Swahili', 'English'] },
  { pattern: /kenya(?:n)?|\bken\b|\bnairobi\b|\bmombasa\b|\bkisumu\b|\bnakuru\b/i, primary: 'Swahili', candidates: ['Swahili', 'English'] },
  { pattern: /ethiopia(?:n)?|\beth\b|\baddis\s*ababa\b|\bdire\s*dawa\b|\bhawassa\b/i, primary: 'Amharic', candidates: ['Amharic', 'Oromo', 'English'] },
  { pattern: /somali(?:a|land)?|\bsom\b|\bmogadishu\b|\bhargeisa\b/i, primary: 'Somali', candidates: ['Somali', 'Arabic', 'English'] },
  { pattern: /rwanda(?:n)?|\brwa\b|\bkigali\b/i, primary: 'Kinyarwanda', candidates: ['Kinyarwanda', 'English', 'French', 'Swahili'] },
  { pattern: /burundi(?:an)?|\bbdi\b|\bbujumbura\b|\bgitega\b/i, primary: 'Kirundi', candidates: ['Kirundi', 'French', 'English'] },
  { pattern: /eritrea(?:n)?|\beri\b|\basmara\b/i, primary: 'Tigrinya', candidates: ['Tigrinya', 'Arabic', 'English'] },
  { pattern: /nigeria(?:n)?|\bnga\b|\blagos\b|\babuja\b|\bkano\b|\bibadan\b|\bport\s*harcourt\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /ghana(?:ian)?|\bgha\b|\baccra\b|\bkumasi\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /uganda(?:n)?|\buga\b|\bkampala\b|\bentebbe\b/i, primary: 'English', candidates: ['English', 'Swahili'] },
  { pattern: /zambia(?:n)?|\bzmb\b|\blusaka\b|\bkitwe\b|\bndola\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /zimbabwe(?:an)?|\bzwe\b|\bharare\b|\bbulawayo\b/i, primary: 'English', candidates: ['English', 'Shona'] },
  { pattern: /liberia(?:n)?|\blbr\b|\bmonrovia\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /malawi(?:an)?|\bmwi\b|\blilongwe\b|\bblantyre\b/i, primary: 'English', candidates: ['English', 'Chichewa'] },
  { pattern: /botswana|\bbwa\b|\bgaborone\b/i, primary: 'English', candidates: ['English', 'Tswana'] },
  { pattern: /namibia(?:n)?|\bnam\b|\bwindhoek\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /gambia(?:n)?|\bgmb\b|\bbanjul\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /lesotho|\blso\b|\bmaseru\b/i, primary: 'Sesotho', candidates: ['Sesotho', 'English'] },
  { pattern: /eswatini|swaziland|\bswz\b|\bmbabane\b/i, primary: 'Swazi', candidates: ['Swazi', 'English'] },
  { pattern: /cameroon(?:ian)?|\bcmr\b|\byaounde\b|\bdouala\b/i, primary: 'French', candidates: ['French', 'English'] },
  { pattern: /guinea(?:n)?|\bgin\b|\bconakry\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /senegal(?:ese)?|\bsen\b|\bdakar\b|\bthies\b/i, primary: 'French', candidates: ['French', 'Wolof'] },
  { pattern: /\bmali(?:an)?\b|\bmli\b|\bbamako\b/i, primary: 'French', candidates: ['French', 'Bambara'] },
  { pattern: /benin(?:ese|ois)?|\bben\b|\bcotonou\b|\bporto[\s-]*novo\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /togo(?:lese)?|\btgo\b|\blome\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /\bniger(?:ien)?\b|\bner\b|\bniamey\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /gabon(?:ese)?|\bgab\b|\blibreville\b/i, primary: 'French', candidates: ['French'] },
  { pattern: /\bchad(?:ian)?\b|\btcd\b|\bn['’]?djamena\b/i, primary: 'French', candidates: ['French', 'Arabic'] },
  { pattern: /madagascar|malagasy|\bmdg\b|\bantananarivo\b/i, primary: 'Malagasy', candidates: ['Malagasy', 'French'] },
  { pattern: /mauritius|mauritian|\bmus\b|\bport\s*louis\b/i, primary: 'English', candidates: ['English', 'French'] },
  { pattern: /angola(?:n)?|\bago\b|\bluanda\b/i, primary: 'Portuguese', candidates: ['Portuguese'] },
  { pattern: /mozambiqu(?:e|an)|\bmoz\b|\bmaputo\b/i, primary: 'Portuguese', candidates: ['Portuguese'] },

  // Europe
  { pattern: /\bfranc(?:e|ais|aise)\b|\bfrench\b|\bfra\b|\bparis\b|\blyon\b|\bmarseille\b/i, primary: 'French', candidates: ['French', 'English'] },
  { pattern: /german(?:y)?|\bdeutsch|\bdeu\b|\bberlin\b|\bmunich\b|\bfrankfurt\b|\bhamburg\b/i, primary: 'German', candidates: ['German', 'English'] },
  { pattern: /austria(?:n)?|\baut\b|\bvienna\b/i, primary: 'German', candidates: ['German', 'English'] },
  { pattern: /switzerland|\bswiss\b|\bche\b|\bzurich\b|\bgeneva\b|\bbern\b|\bbasel\b/i, primary: 'German', candidates: ['German', 'French', 'Italian'] },
  { pattern: /belgi(?:um|an)|\bbel\b|\bbrussels\b|\bantwerp\b|\bghent\b/i, primary: 'Dutch', candidates: ['Dutch', 'French', 'German'] },
  { pattern: /netherland(?:s)?|\bdutch\b|\bholland\b|\bnld\b|\bamsterdam\b|\brotterdam\b|\butrecht\b/i, primary: 'Dutch', candidates: ['Dutch', 'English'] },
  { pattern: /ital(?:y|ian)|\bita\b|\brome\b|\bmilan\b|\bturin\b|\bnaples\b|\bflorence\b/i, primary: 'Italian', candidates: ['Italian', 'English'] },
  { pattern: /\bspain\b|\bspanish\b|\besp\b|\bmadrid\b|\bbarcelona\b|\bvalencia\b|\bseville\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /portug(?:al|uese)|\bprt\b|\blisbon\b|\bporto\b/i, primary: 'Portuguese', candidates: ['Portuguese', 'English'] },
  { pattern: /poland|\bpolish\b|\bpol\b|\bwarsaw\b|\bkrakow\b/i, primary: 'Polish', candidates: ['Polish', 'English'] },
  { pattern: /romania(?:n)?|\brou\b|\bbucharest\b|\bcluj\b/i, primary: 'Romanian', candidates: ['Romanian', 'English'] },
  { pattern: /moldov(?:a|an)|\bmda\b|\bchisinau\b/i, primary: 'Romanian', candidates: ['Romanian', 'Russian'] },
  { pattern: /hungar(?:y|ian)|\bhun\b|\bbudapest\b/i, primary: 'Hungarian', candidates: ['Hungarian', 'English'] },
  { pattern: /greec(?:e)|greek|\bgrc\b|\bathens\b|\bthessaloniki\b/i, primary: 'Greek', candidates: ['Greek', 'English'] },
  { pattern: /cyprus|cypriot|\bcyp\b|\bnicosia\b/i, primary: 'Greek', candidates: ['Greek', 'Turkish', 'English'] },
  { pattern: /swed(?:en|ish)|\bswe\b|\bstockholm\b|\bgothenburg\b/i, primary: 'Swedish', candidates: ['Swedish', 'English'] },
  { pattern: /norway|norwegian|\bnor\b|\boslo\b|\bbergen\b/i, primary: 'Norwegian', candidates: ['Norwegian', 'English'] },
  { pattern: /denmark|danish|\bdnk\b|\bcopenhagen\b/i, primary: 'Danish', candidates: ['Danish', 'English'] },
  { pattern: /finland|finnish|\bfin\b|\bhelsinki\b/i, primary: 'Finnish', candidates: ['Finnish', 'Swedish', 'English'] },
  { pattern: /iceland(?:ic)?|\bisl\b|\breykjavik\b/i, primary: 'Icelandic', candidates: ['Icelandic', 'English'] },
  { pattern: /ireland|irish|\birl\b|\bdublin\b|\bcork\b/i, primary: 'English', candidates: ['English', 'Irish'] },
  { pattern: /bulgaria(?:n)?|\bbgr\b|\bsofia\b/i, primary: 'Bulgarian', candidates: ['Bulgarian', 'English'] },
  { pattern: /serbia(?:n)?|\bsrb\b|\bbelgrade\b/i, primary: 'Serbian', candidates: ['Serbian', 'English'] },
  { pattern: /croatia(?:n)?|\bhrv\b|\bzagreb\b/i, primary: 'Croatian', candidates: ['Croatian', 'English'] },
  { pattern: /slovenia(?:n)?|\bsvn\b|\bljubljana\b/i, primary: 'Slovenian', candidates: ['Slovenian', 'English'] },
  { pattern: /slovak(?:ia)?|\bsvk\b|\bbratislava\b/i, primary: 'Slovak', candidates: ['Slovak', 'English'] },
  { pattern: /albania(?:n)?|\bkosovo|\bkosovar|\balb\b|\btirana\b|\bpristina\b/i, primary: 'Albanian', candidates: ['Albanian', 'English'] },
  { pattern: /montenegr(?:o|in)|\bmne\b|\bpodgorica\b/i, primary: 'Montenegrin', candidates: ['Montenegrin', 'Serbian'] },
  { pattern: /lithuania(?:n)?|\bltu\b|\bvilnius\b/i, primary: 'Lithuanian', candidates: ['Lithuanian', 'English'] },
  { pattern: /latvia(?:n)?|\blva\b|\briga\b/i, primary: 'Latvian', candidates: ['Latvian', 'Russian'] },
  { pattern: /estonia(?:n)?|\best\b|\btallinn\b/i, primary: 'Estonian', candidates: ['Estonian', 'English'] },
  { pattern: /luxembourg(?:ish)?|\blux\b/i, primary: 'Luxembourgish', candidates: ['Luxembourgish', 'French', 'German'] },
  { pattern: /malta|maltese|\bmlt\b/i, primary: 'Maltese', candidates: ['Maltese', 'English'] },

  // Americas & Oceania
  { pattern: /brazil(?:ian)?|\bbrasil|\bbrasileir[oa]|\bbra\b|\bsao\s*paulo\b|\brio\s*de\s*janeiro\b|\bbrasilia\b/i, primary: 'Portuguese', candidates: ['Portuguese', 'English'] },
  { pattern: /mexic(?:o|an)|\bmex\b|\bguadalajara\b|\bmonterrey\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /colombia(?:n)?|\bcol\b|\bbogota\b|\bmedellin\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /argentin(?:a|e|ian)|\barg\b|\bbuenos\s*aires\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /peru(?:vian)?|\bper\b|\blima\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /chile(?:an)?|\bchl\b|\bsantiago\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /venezuela(?:n)?|\bven\b|\bcaracas\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /ecuador(?:ian)?|\becu\b|\bquito\b|\bguayaquil\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /bolivia(?:n)?|\bbol\b|\bla\s*paz\b/i, primary: 'Spanish', candidates: ['Spanish', 'Quechua'] },
  { pattern: /paraguay(?:an)?|\bpry\b|\basuncion\b/i, primary: 'Spanish', candidates: ['Spanish', 'Guarani'] },
  { pattern: /uruguay(?:an)?|\bury\b|\bmontevideo\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /cuba(?:n)?|\bcub\b|\bhavana\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /guatemala(?:n)?|\bgtm\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /hondur(?:as|an)|\bhnd\b|\btegucigalpa\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /nicaragua(?:n)?|\bnic\b|\bmanagua\b/i, primary: 'Spanish', candidates: ['Spanish'] },
  { pattern: /panama(?:nian)?|\bpan\b/i, primary: 'Spanish', candidates: ['Spanish', 'English'] },
  { pattern: /haiti(?:an)?|\bhti\b|\bport[\s-]*au[\s-]*prince\b/i, primary: 'Haitian Creole', candidates: ['Haitian Creole', 'French'] },
  { pattern: /canad(?:a|ian)|\bcan\b|\btoronto\b|\bvancouver\b|\bmontreal\b|\bottawa\b/i, primary: 'English', candidates: ['English', 'French'] },
  { pattern: /australia(?:n)?|\baus\b|\bsydney\b|\bmelbourne\b|\bbrisbane\b|\bperth\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /jamaica(?:n)?|\bjam\b|\bkingston\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /trinidad|tobago|\btto\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /guyana|guyanese|\bguy\b|\bgeorgetown\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /barbados|barbadian|\bbrb\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /baham(?:as|ian)|\bbhs\b|\bnassau\b/i, primary: 'English', candidates: ['English'] },
  { pattern: /belize(?:an)?|\bblz\b/i, primary: 'English', candidates: ['English', 'Spanish'] },
  { pattern: /fiji(?:an)?|\bfji\b|\bsuva\b/i, primary: 'English', candidates: ['English', 'Fijian', 'Hindi'] },
  { pattern: /\bsurina(?:me|mese)\b|\bsur\b|\bparamaribo\b/i, primary: 'Dutch', candidates: ['Dutch', 'English'] },
];

function matchSingleInput(raw: string | null | undefined): NativeLanguageResolution | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  for (const rule of NATIVE_LANGUAGE_RULES) {
    if (rule.pattern.test(s)) {
      return {
        upper: rule.primary.toUpperCase(),
        primary: rule.primary,
        candidates: [...rule.candidates],
        matched: true,
      };
    }
  }
  return null;
}

/**
 * Resolves native language cleanly from student nationality / country / region signals.
 * Order of precedence:
 *   1) nationality ("jatiyotha")
 *   2) country
 *   3) addressCountry
 *   4) placeOfBirth / region
 * Single-official-language countries return that official language;
 * multi-language countries return the most common native language.
 */
export function resolveNativeLanguageInfo(
  ...signals: Array<string | null | undefined>
): NativeLanguageResolution {
  for (const signal of signals) {
    const hit = matchSingleInput(signal);
    if (hit) return hit;
  }
  return {
    upper: '',
    primary: 'English',
    candidates: ['English'],
    matched: false,
  };
}

/**
 * Returns uppercase native language string (e.g. "PERSIAN", "BENGALI", "SWAHILI")
 * or "" when no recognizable country/nationality/region signal is supplied.
 */
export function inferNativeLanguageUppercase(
  ...signals: Array<string | null | undefined>
): string {
  return resolveNativeLanguageInfo(...signals).upper;
}

export function normalizeStoredNativeLanguage(
  explicit: string | null | undefined,
  ...fallbackSignals: Array<string | null | undefined>
): string {
  const clean = String(explicit || '').trim();
  if (clean) return clean.toUpperCase();
  return inferNativeLanguageUppercase(...fallbackSignals);
}
