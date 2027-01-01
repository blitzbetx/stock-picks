// Hand-picked choices. Names for ETFs come from the exchange files, never from here.
export const COMMODITIES = [
  ['GC=F', 'Gold', 'gold, xau, bullion', 'COMEX'], ['SI=F', 'Silver', 'silver, xag', 'COMEX'],
  ['PL=F', 'Platinum', 'platinum', 'NYMEX'], ['PA=F', 'Palladium', 'palladium', 'NYMEX'],
  ['HG=F', 'Copper', 'copper', 'COMEX'], ['CL=F', 'Crude Oil (WTI)', 'oil, crude, crude oil, wti', 'NYMEX'],
  ['BZ=F', 'Crude Oil (Brent)', 'oil, brent, crude oil', 'NYMEX'], ['NG=F', 'Natural Gas', 'natural gas, gas', 'NYMEX'],
];
export const US_ETFS = `SPY VOO IVV SPLG RSP VTI ITOT SCHB QQQ QQQM ONEQ DIA IWM IWB IWF IWD IWN IWO VTV VUG VB VO VV MDY IJH IJR SCHX SCHD SCHG VIG VYM DVY HDV NOBL DGRO SDY
VT ACWI VXUS VEA VWO IEFA IEMG EFA EEM VGK VPL EWU EWG EWJ EWQ EWC EWA EWZ EWT EWY INDA MCHI FXI EIRL EZU IXUS
XLK XLF XLE XLV XLY XLP XLI XLU XLB XLRE XLC VGT VHT VFH VDE VNQ SMH SOXX IBB XBI ITA KRE KBE XOP OIH ICLN TAN LIT BOTZ HACK CIBR ARKK ARKG IYR SKYY JETS PAVE URA
AGG BND TLT IEF SHY LQD HYG JNK TIP BIL SGOV MUB BNDX EMB GOVT VCIT VCSH
GLD IAU GLDM SGOL SLV SIVR PPLT GDX GDXJ COPX USO UNG DBC PDBC CPER
IBIT FBTC GBTC ARKB BITB HODL ETHA ETHE FETH MTUM QUAL USMV VLUE JEPI JEPQ TQQQ SQQQ SSO`.split(/\s+/);
export const LONDON_ETFS = `VUSA VUAG CSP1 CSPX VWRL VWRP VEVE VFEM VUKE ISF VMID SWDA IWDA HMWO EQQQ CNDX CNX1 EQGB IITU INRG VAGP IGLT SGLN SGLD IGLN PHAU SSLN PHAG IB01`.split(/\s+/);
export const ETF_ALIASES = {
  SPY: 's&p 500, sp500, s&p', VOO: 's&p 500, sp500, vanguard s&p 500', IVV: 's&p 500, sp500', QQQ: 'nasdaq 100, nasdaq',
  GLD: 'gold etf', IAU: 'gold etf', IBIT: 'bitcoin etf, bitcoin fund', FBTC: 'bitcoin etf', VT: 'world, all world', ACWI: 'world',
  'VUSA.L': 's&p 500, sp500', 'CSPX.L': 's&p 500, sp500', 'VWRL.L': 'all world, world', 'VWRP.L': 'all world, world', 'IWDA.L': 'msci world, world', 'SGLN.L': 'gold etf', 'EQQQ.L': 'nasdaq 100',
};
export const ALIASES = {
  'GL9.IR': 'glambia', 'RYA.IR': 'ryan air', RYAAY: 'ryan air', 'KRZ.IR': 'kerry, kerry gold', 'A5G.IR': 'aib, allied irish banks', 'BIRG.IR': 'bank of ireland, boi',
  'PTSB.IR': 'permanent tsb', GOOGL: 'google', GOOG: 'google', META: 'facebook, instagram', NKE: 'nike', 'BRK-B': 'berkshire', 'BRK-A': 'berkshire', KO: 'coke, coca cola', MCD: 'mcdonalds',
  'BTC-USD': 'bitcoin', 'ETH-USD': 'ethereum, ether', 'XRP-USD': 'ripple', 'BNB-USD': 'binance',
};
export const POPULAR = ['GC=F', 'BTC-USD', 'AAPL', 'NVDA', 'TSLA', 'MSFT', 'RYA.IR', 'AMZN', 'GOOGL', 'NKE', 'ETH-USD', 'VOO', 'GLD', 'KRZ.IR', 'GL9.IR', 'META', 'SHEL.L', 'CL=F', 'A5G.IR', 'QQQ'];
export const MANDATORY = ['GC=F', 'GLD', 'BTC-USD', 'NKE', 'RYA.IR', 'GL9.IR', 'KRZ.IR'];
// Yahoo adds numbers to some coin tickers. Each of these was checked by name against Yahoo.
// Left out: stablecoins, and SHIB, PEPE and BONK because Yahoo rounds their closes too heavily to score fairly.
export const CRYPTO = `BTC ETH BNB XRP SOL TRX HYPE32196 ZEC XMR DOGE LINK ADA TON11419 XLM BCH NEAR LTC UNI7083 AVAX SUI20947 HBAR TAO22974 ENA CRO QNT AAVE ALGO DOT WLD ICP ETC ARB11841 ONDO JUP29210 KAS POL28321 RENDER CAKE XDC ATOM INJ DASH FIL STX4847 VET APT21794 SEI XTZ CRV LDO FET OP GRT6719 IMX10603 IOTA COMP5692 BAT AXS THETA NEO MANA SAND EGLD QTUM`.split(' ').map((s) => s + '-USD');
