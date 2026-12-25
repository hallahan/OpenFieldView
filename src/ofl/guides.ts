// Which codes a kind of work reaches for, shown on the reference page. A
// guide is a way into the list, not a rule: every code is open to every job.

export interface Guide {
  id: string;
  title: string;
  about: string;
  groups: { title: string; codes: string[] }[];
}

export const GUIDES: Guide[] = [
  {
    id: 'boundary',
    title: 'Boundary retracement',
    about:
      'Every monument is one of four codes, and its attributes say the rest: what it is, its size, what is stamped on it, what it is set in and which corner it marks. In California a record of survey shows each monument found, set, reset, replaced or removed with its kind, size and location (Business and Professions Code 8764), and a monument set carries its surveyor’s license number (8772), which is why SET will not store without a marking. Searched, not found is evidence too.',
    groups: [
      { title: 'Monuments', codes: ['FND', 'SET', 'SNF', 'CALC'] },
      { title: 'What witnesses a corner', codes: ['RFM', 'TIE', 'BRT', 'ACC', 'LTR'] },
      { title: 'Occupation and use', codes: ['OCC', 'FNC', 'FCL', 'FBW', 'FWD', 'FPT', 'GATE', 'WLT', 'BPS', 'ENC', 'ENCR', 'ACS'] },
      { title: 'Lines worked out in the office or staked', codes: ['BDY', 'ROW', 'CLN', 'ESM', 'TIEL', 'JUR'] },
    ],
  },
  {
    id: 'subdivision',
    title: 'Subdivision and parcel maps',
    about:
      'The Subdivision Map Act has enough durable monuments set that another surveyor can readily retrace the map, with at least one exterior boundary line monumented or referenced before the map records; interior monuments may follow by a date the map certifies (Government Code 66495 to 66498). Set each one with SET and say which corner it is. A corner that falls where nothing can be set goes in as CALC with the reason, beside its reference monuments.',
    groups: [
      { title: 'Monuments', codes: ['FND', 'SET', 'CALC', 'RFM'] },
      { title: 'Map lines', codes: ['TRB', 'LOTL', 'BDY', 'CLN', 'ROW', 'ESM', 'ESMA', 'SBK'] },
      { title: 'Staking the improvements', codes: ['STK', 'PAD', 'GRD', 'ASB'] },
    ],
  },
  {
    id: 'alta',
    title: 'ALTA/NSPS land title surveys',
    about:
      'The standards ask for what is visible on the ground: buildings and their heights, access, parking counts, evidence of utilities, encroachments, water, cemeteries and recent earth moving. Each has a code, so nothing is left to a note.',
    groups: [
      { title: 'Boundary and possession', codes: ['FND', 'SET', 'SNF', 'OCC', 'ENC', 'ENCR', 'ACS', 'FNC', 'WLT'] },
      { title: 'Buildings', codes: ['BLD', 'BLDA', 'OVH', 'ROOF', 'FFE', 'DOOR', 'STEP', 'DECK'] },
      { title: 'Parking and paving', codes: ['PKA', 'PKC', 'STR', 'DWY', 'TC', 'SW', 'RAMP'] },
      { title: 'Evidence of utilities', codes: ['UMK', 'UMP', 'PP', 'OHE', 'MH', 'SMH', 'DMH', 'WV', 'WM', 'FH', 'GM', 'EMR', 'TRF', 'CPD', 'VLT', 'INL'] },
      { title: 'Easements, water and the rest', codes: ['ESM', 'ESMA', 'SBK', 'EW', 'WET', 'GRV', 'RWK', 'DBR', 'SGN'] },
    ],
  },
  {
    id: 'blm',
    title: 'Public land (BLM cadastral) surveys',
    about:
      'Follows the Manual of Surveying Instructions (2009). Corner on a monument names the kind of corner, from township and section corners to closing, meander and witness corners and mineral survey corners; Corner ID takes its place in the rectangular system, such as T2N R3E S14/S15/S22/S23. Origin tells an original government monument from a later one. On a corner that is set, Position from records how a lost corner was restored: single or double proportion, one or two point control, or the grant and irregular boundary adjustments.',
    groups: [
      { title: 'Corners', codes: ['FND', 'SET', 'SNF', 'CALC', 'RFM'] },
      { title: 'Accessories', codes: ['BRT', 'ACC', 'LTR', 'BPS'] },
      { title: 'Calls along the line', codes: ['TCL'] },
      { title: 'Lines', codes: ['SECL', 'GRT', 'MEA', 'MDL', 'OBK', 'JUR'] },
      { title: 'Water boundaries', codes: ['OHW', 'EW', 'TOB', 'THW', 'MHW', 'BAR'] },
      { title: 'Mineral surveys', codes: ['CLMC', 'DISC', 'CLML'] },
    ],
  },
  {
    id: 'highway',
    title: 'Highway and DOT topo',
    about:
      'Everything a transportation agency’s library covers for a topo crew. Asphalt and concrete have codes of their own, so the plan shows where one ends and the other begins. Each code already knows its surface, so pavement goes in the ground model while decks, soffits and what stands above the ground stay out, with nothing asked at the shot.',
    groups: [
      { title: 'Asphalt', codes: ['AC', 'ACB', 'ACP', 'ACA'] },
      { title: 'Concrete', codes: ['PCC', 'PCB', 'PCP', 'PCA'] },
      { title: 'Other pavement lines', codes: ['ETW', 'ES', 'HNG', 'CRN', 'JNT', 'RMB', 'EP', 'PBK', 'PVS', 'DWY', 'DRD'] },
      { title: 'Curb and walk', codes: ['TC', 'GFL', 'LIP', 'BOC', 'DIKE', 'SW', 'RAMP', 'DWS', 'XGT', 'MED'] },
      { title: 'Striping and markers', codes: ['STR', 'PMK', 'RPM', 'DLN', 'MKR'] },
      { title: 'Barriers', codes: ['GR', 'GRE', 'CBR', 'CSH', 'HRL', 'CTG'] },
      { title: 'Signs, signals and lighting', codes: ['SGN', 'SGL', 'SIG', 'LUM', 'PBX', 'CAB', 'DET', 'ITS'] },
      { title: 'Bridges and walls', codes: ['BDK', 'BDS', 'BJT', 'BRL', 'ABT', 'WGW', 'PIER', 'COL', 'SOF', 'LOWC', 'UGS', 'UGL', 'APS', 'SPV', 'CLR', 'WLT', 'WLB'] },
      { title: 'Drainage', codes: ['FL', 'DTT', 'DTB', 'DDR', 'INL', 'INB', 'DMH', 'INV', 'CULV', 'CUE', 'HDW', 'RRP'] },
      { title: 'Terrain', codes: ['GND', 'BRK', 'TOP', 'TOE', 'XS'] },
      { title: 'Rail', codes: ['RAIL', 'TRK', 'SWT', 'RXG', 'BLT', 'RXS'] },
    ],
  },
  {
    id: 'site',
    title: 'Commercial and residential site plans',
    about: 'A design topo for an architect or civil engineer: the buildings, the paving, the trees with their trunks and driplines, and every utility that shows.',
    groups: [
      { title: 'Buildings', codes: ['BLD', 'BLDA', 'FFE', 'DOOR', 'OVH', 'STEP', 'DECK', 'POOL', 'ACU', 'RDL'] },
      { title: 'Paving and walks', codes: ['AC', 'ACA', 'PCC', 'PCA', 'EP', 'DWY', 'PAVA', 'PKA', 'PKC', 'TC', 'GFL', 'SW', 'SLB', 'RAMP', 'WST', 'STR'] },
      { title: 'Walls, fences and furnishings', codes: ['WLT', 'WLB', 'FNC', 'FCL', 'FWD', 'GATE', 'PEN', 'BOL', 'LUM', 'SGN', 'MBX', 'FURN'] },
      { title: 'Trees and planting', codes: ['TRD', 'TRC', 'TRP', 'DRP', 'SHB', 'HDG', 'PLN', 'LSA'] },
      { title: 'Utilities at the surface', codes: ['WM', 'WV', 'FH', 'FDC', 'BFP', 'HSB', 'SCO', 'SMH', 'GM', 'EMR', 'TRF', 'CPD', 'ICV', 'EVC', 'INL', 'DMH'] },
      { title: 'Ground', codes: ['GND', 'BRK', 'TOP', 'TOE', 'FL'] },
    ],
  },
  {
    id: 'water',
    title: 'Streams, wetlands and shores',
    about: 'For channel surveys, restoration design, flood studies, wetland delineations and tidal boundaries.',
    groups: [
      { title: 'Channel', codes: ['THW', 'BED', 'TOB', 'BKT', 'EW', 'WSE', 'XSP', 'SND'] },
      { title: 'Indicators', codes: ['BKF', 'OHW', 'HWM', 'GGE'] },
      { title: 'Habitat and bank condition', codes: ['HAB', 'LWD', 'BAR', 'HCT', 'CUTB', 'RVT', 'RPE', 'SPR'] },
      { title: 'Wetlands', codes: ['WET', 'WETA', 'WFL', 'WDP'] },
      { title: 'Shore and tide', codes: ['MHW', 'TID', 'DUNE', 'DOCK', 'JTY', 'BUOY'] },
      { title: 'Sensitive areas and species', codes: ['ESA', 'ESAA', 'ESP', 'BIO', 'SPP'] },
    ],
  },
  {
    id: 'mining',
    title: 'Mining',
    about: 'Open pit and quarry surveys for volumes and compliance, underground workings, exploration, and the claims themselves.',
    groups: [
      { title: 'Pit and quarry', codes: ['CRST', 'BTOE', 'HWL', 'HRD', 'SBM', 'PITA', 'BLH', 'CONV', 'LNR'] },
      { title: 'Stockpiles', codes: ['SPT', 'SPS', 'SPA'] },
      { title: 'Underground', codes: ['SPAD', 'RIB', 'BACK', 'SILL', 'DCL', 'FACE', 'PLR', 'STPE', 'UGF', 'RBLT'] },
      { title: 'Openings, subsidence and reclamation', codes: ['MOP', 'SHFT', 'SUBS', 'RCA'] },
      { title: 'Exploration and geology', codes: ['DHC', 'TRCH', 'SAMP', 'GEO', 'FLT', 'SDP'] },
      { title: 'Claims', codes: ['CLMC', 'DISC', 'CLML'] },
    ],
  },
  {
    id: 'utilities',
    title: 'Utility mapping',
    about:
      'Buried lines carry a Quality attribute after ASCE 38: D from records, C from surface features, B from a locator’s marks, A exposed and shot. A locator’s paint gets UMK, and a pothole gets PHL with the depth measured.',
    groups: [
      { title: 'Locating', codes: ['UMK', 'PHL', 'UMP'] },
      { title: 'Buried lines', codes: ['UE', 'USL', 'UG', 'UOL', 'UC', 'UFO', 'UW', 'USS', 'UFM', 'URW', 'UIR', 'UHT', 'UUK', 'SDL'] },
      { title: 'Overhead', codes: ['OHE', 'OHC', 'PP', 'GUY', 'GUYW', 'WHT'] },
      { title: 'Structures', codes: ['MH', 'SMH', 'DMH', 'EMH', 'CMH', 'VLT', 'UBX', 'PBX', 'INV'] },
      { title: 'At the surface', codes: ['WV', 'GV', 'VLV', 'WM', 'GM', 'EMR', 'FH', 'SCO', 'VNT', 'URS', 'TRF', 'CPD', 'CPT', 'UTP'] },
    ],
  },
  {
    id: 'construction',
    title: 'Construction staking and as-builts',
    about: 'What was staked, what was built, and the quantities in between.',
    groups: [
      { title: 'Staking and checks', codes: ['STK', 'GRD', 'ASB'] },
      { title: 'Earthwork and quantities', codes: ['PAD', 'EXC', 'QTY', 'QTA', 'SPT', 'SPS', 'LIM'] },
      { title: 'Erosion control', codes: ['ECL', 'ECA'] },
    ],
  },
  {
    id: 'control',
    title: 'Control, scanning and aerial mapping',
    about: 'Control carries its designation and is kept out of the surface. Targets and check points for drone, aerial and mobile mapping have their own codes, so a check point is never mistaken for a target.',
    groups: [
      { title: 'Control', codes: ['CP', 'BM', 'TBM', 'TRV', 'AZM', 'TPT', 'CHK'] },
      { title: 'Targets and checks', codes: ['GCP', 'CKP', 'SCT'] },
      { title: 'Monitoring', codes: ['DFM', 'PIEZ', 'MW', 'BOR', 'CRK', 'SCARP', 'SLDA'] },
    ],
  },
];

/** Feature libraries other organizations publish, for comparison. They are theirs: linked, never copied here. */
export const OTHER_LIBRARIES: { name: string; by: string; file?: string; page: string; note: string }[] = [
  {
    name: 'GlobalFeatures',
    by: 'Trimble',
    file: 'https://help.fieldsystems.trimble.com/trimble-access-downloads/Templates/GlobalFeatures.fxl',
    page: 'https://help.fieldsystems.trimble.com/trimble-access/latest/en/downloads-templates.htm',
    note: 'The sample library that comes with Trimble Access: about 110 general topo codes.',
  },
  {
    name: 'WisDOT survey feature library',
    by: 'Wisconsin Department of Transportation',
    file: 'https://c3dkb.dot.wi.gov/Content/doc/srvy/FT_3_2024.fxl',
    page: 'https://c3dkb.dot.wi.gov/Content/c3d/srvy/srvy-slct-lbry-data-cllctr.htm',
    note: 'About 460 codes for highway topo, matched to the department’s Civil 3D setup.',
  },
  {
    name: 'KYTC survey codes',
    by: 'Kentucky Transportation Cabinet',
    file: 'https://transportation.ky.gov/Highway-Design/Survey%20Documents/KYTC_SURVEYCODES_NOV2025.fxl',
    page: 'https://transportation.ky.gov/Highway-Design/Pages/Survey-Self-Help.aspx',
    note: 'About 280 codes for highway design surveys.',
  },
  {
    name: 'MDT survey and cadastral libraries',
    by: 'Montana Department of Transportation',
    file: 'https://www.mdt.mt.gov/other/webdata/external/CADDResources/Surv/TAFeatureFiles.zip',
    page: 'https://www.mdt.mt.gov/business/dgtdlv/const-surv.aspx',
    note: 'A zip with a topo library of about 130 codes and a separate cadastral library.',
  },
  {
    name: 'CSAC feature code library',
    by: 'California Department of Transportation (Caltrans)',
    page: 'https://misc-external.dot.ca.gov/cadd/index.htm',
    note: 'The Caltrans survey library, on the department’s CADD resources site for consultants. The site’s terms have to be accepted before anything downloads.',
  },
  {
    name: 'Federal Lands Highway survey library',
    by: 'Federal Highway Administration',
    page: 'https://highways.dot.gov/federal-lands/cadd-support/survey-library',
    note: 'Numeric survey codes for Bentley OpenRoads. There is no Trimble feature library in it.',
  },
];
