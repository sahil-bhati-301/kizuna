// British and American spellings that count as the same word. Checked by hand: neither spelling of a
// pair may be another word too. That is why these are missing: metre/meter, tyre/tire, cheque/check,
// draught/draft, kerb/curb, programme/program, storey/story, licence/license, practise/practice,
// savoury/savory and arbour/arbor (a herb, an axle), rigour/rigor (rigor mortis), disc/disk,
// analyses/analyzes (also more than one analysis), mum/mom, dyke/dike.

/** Groups of letters that differ, and the words (British spelling) in which they do. */
const BY_LETTERS: readonly (readonly [british: string, american: string, words: string])[] = [
  [
    'our',
    'or',
    `ardour armour armoured armourer armouring armoury behaviour behavioural belaboured candour
    clamour clamoured clamouring colour colourant colouration coloured colourful colourfully
    colourfulness colouring colourless demeanour discolour discolouration discoloured discolouring
    dishonour dishonourable dishonourably dishonoured dishonouring enamoured endeavour endeavoured
    endeavouring favour favourable favourably favoured favouring favourite favouritism fervour
    flavour flavoured flavouring flavourless glamour harbour harboured harbouring honour honourable
    honourably honoured honouring humour humoured humouring humourless labour laboured labourer
    labouring misbehaviour misdemeanour multicoloured neighbour neighbourhood neighbouring
    neighbourliness neighbourly odour odourless parlour rancour rumour rumoured saviour savour
    savoured savouring splendour succour tricolour tumour uncoloured unfavourable unfavourably
    unfavoured unsavoury valour vapour varicoloured vigour watercolour`,
  ],
  [
    'tre',
    'ter',
    `amphitheatre barycentre centilitre centimetre centre decalitre decametre decilitre decimetre
    dekametre epicentre goitre hectolitre hectometre hypocentre kilolitre kilometre litre lustre
    lacklustre microlitre millilitre millimetre nanometre reconnoitre saltpetre sceptre spectre
    theatre`,
  ],
  ['bre', 'ber', 'calibre fibre sabre sombre'],
  ['gre', 'ger', 'meagre'],
  ['chre', 'cher', 'ochre sepulchre'],
  ['ence', 'ense', 'defence defenceless offence pretence'],
  ['logue', 'log', 'catalogue dialogue'],
  [
    'll',
    'l',
    `chilli chillies councillor counsellor duellist marvellous marvellously medallist panellist
    tranquillity unequalled unlabelled unrivalled woollen`,
  ],
  ['l', 'll', 'appal distil enrol enrolment enthral instalment instil unskilful'],
  ['fil', 'fill', 'fulfil fulfilment'],
  [
    'ae',
    'e',
    `aeon aesthetic aesthetically aesthetics anaemia anaemic anaesthesia anaesthetic anaesthetist
    archaeological archaeologist archaeology caecum caesarean caesium chimaera encyclopaedia
    encyclopaedic faecal faeces gynaecological gynaecologist gynaecology haematology haematoma
    haemoglobin haemophilia haemophiliac haemorrhage haemorrhoid haemostasis hyperaemia
    hypoglycaemia ischaemia leukaemia mediaeval orthopaedic orthopaedics orthopaedist paediatric
    paediatrician paediatrics palaeolithic palaeontologist palaeontology primaeval septicaemia
    toxaemia uraemia`,
  ],
  [
    'oe',
    'e',
    `amoeba amoebic coenesthesia diarrhoea foetal foetus homoeopathic homoeopathy oedema oesophagus
    oestrogen oestrus`,
  ],
  [
    'ould',
    'old',
    `mould moulded moulding mouldy remould remoulded remoulding smoulder smouldered smouldering`,
  ],
  ['oult', 'olt', 'moult moulted moulting'],
  ['ough', 'ow', 'plough ploughed ploughing ploughman ploughshare snowplough'],
  ['ulph', 'ulf', 'sulphate sulphide sulphite sulphur sulphuration sulphuric sulphurous'],
  ['sc', 'sk', 'mollusc sceptic sceptical sceptically scepticism'],
  [
    'gement',
    'gment',
    'abridgement acknowledgement judgement judgemental lodgement misjudgement prejudgement',
  ],
  ['eable', 'able', 'likeable loveable moveable saleable sizeable unmoveable unshakeable'],
  ['grey', 'gray', 'grey greyer greying greyish greyness'],
  ['mme', 'm', 'centigramme gramme kilogramme milligramme'],
  ['pp', 'p', 'kidnapped kidnapper kidnapping worshipped worshipper worshipping'],
  ['yse', 'yze', 'analyse catalyse paralyse'],
  ['ysed', 'yzed', 'analysed catalysed paralysed'],
  ['yser', 'yzer', 'analyser'],
  ['ysing', 'yzing', 'analysing catalysing paralysing'],
];

/** Verbs that double the l: travelled and traveled. */
const DOUBLED_L = `bedevil bevel cancel channel chisel counsel dial dishevel duel enamel equal fuel
  funnel gambol grovel jewel label level libel marshal marvel model panel pedal pencil quarrel refuel
  relabel remodel revel rival shovel shrivel signal snorkel spiral stencil swivel tassel total travel
  tunnel unravel`;

/**
 * Verbs in -ise and -ize, without that ending, listed one by one: in "advertise", "exercise" or
 * "prise" the s is no matter of spelling. After a colon: the American stem, if it differs.
 */
const ISE_VERBS = `acclimat actual aggrand agon american amort anaesthet:anesthet antagon apolog apostat
  arabic atom author bapt brutal burglar cannibal canon capital carbon categor cauter central
  character civil colon commercial computer critic crystall custom decentral decolor decolour:decolor
  dehuman demilitar demobil democrat demon demoral deodor depolar depressur destabil desulphur:desulfur
  digit disorgan dramat econom emphas energ epitom equal eulog euthan external factor familiar
  fantas fertil final formal fossil fratern galvan general global glamor harmon homogen hospital
  human hybrid hypnot ideal idol immobil immun individual industrial initial institutional internal
  international ion italic item japan jeopard journal legal legitim liberal lion local magnet
  marginal material maxim mechan memor mesmer militar mineral minim mobil modern moistur monet
  monopol moral motor nasal national natural neutral nominal normal notar optim organ ostrac oxid
  palatal pasteur patron pedestrian penal personal philosoph plagiar plural polar politic
  polymer popular pressur priorit privat proselyt public pulver random rational real recogn
  regular reorgan revital revolution ritual roman romantic sanit satir scrutin secular sensit
  sentimental serial sermon social solemn soliloqu special stabil standard steril stigmat styl
  subsid summar symbol sympath synchron synthes systemat tantal terror theor total tranquil tranquill:tranquil traumat
  tyrann union urban util vandal vapor verbal victim visual vital vocal volatil vulcan vulgar
  western woman`;

/** Words of which more than some letters differ, and forms that the lists above do not make. */
const PAIRS = `accoutrement:accouterment aerofoil:airfoil aeroplane:airplane ageing:aging
  aluminium:aluminum appetiser:appetizer appetising:appetizing artefact:artifact axe:ax behove:behoove carburettor:carburetor
  cauldron:caldron centred:centered centrefield:centerfield centrepiece:centerpiece
  centring:centering chequered:checkered cosier:cozier cosily:cozily cosiness:coziness cosy:cozy
  doughnut:donut fibreboard:fiberboard fibreglass:fiberglass gelatine:gelatin glycerine:glycerin
  hiccough:hiccup jewellery:jewelry liquorice:licorice manoeuvrable:maneuverable
  manoeuvre:maneuver manoeuvred:maneuvered manoeuvring:maneuvering maths:math moustache:mustache
  moustached:mustached omelette:omelet phoney:phony pyjama:pajama skilful:skillful
  skilfully:skillfully skilfulness:skillfulness speciality:specialty unauthorised:unauthorized
  uncivilised:uncivilized unorganised:unorganized unpasteurised:unpasteurized
  unrecognised:unrecognized unspecialised:unspecialized verandah:veranda waggon:wagon
  wilful:willful wilfully:willfully wilfulness:willfulness yoghurt:yogurt`;

const ISE_ENDINGS = ['e', 'es', 'ed', 'ing', 'er', 'ers', 'able', 'ation', 'ations', 'ational'];

const listed = (words: string): string[] => words.trim().split(/\s+/);

/** The regular plural (or the -s form of a verb). */
function withS(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  return /(?:s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`;
}

/** British to American. A few words have two British spellings: desulphurise and desulphurize. */
export const AMERICAN_SPELLING: ReadonlyMap<string, string> = (() => {
  const pairs = new Map<string, string>();
  const add = (british: string, american: string) => {
    // "axes" belongs to both axe and ax.
    if (british !== american) pairs.set(british, american);
  };
  const addWithS = (british: string, american: string) => {
    add(british, american);
    // "analyses", "catalyses" and "paralyses" are also plurals of nouns in -ysis.
    if (!/(?:yse|maths)$/.test(british)) add(withS(british), withS(american));
  };
  for (const [british, american, words] of BY_LETTERS)
    for (const word of listed(words)) addWithS(word, word.replace(british, american));
  for (const pair of listed(PAIRS)) {
    const [british = '', american = ''] = pair.split(':');
    addWithS(british, american);
  }
  for (const verb of listed(DOUBLED_L))
    for (const ending of ['ed', 'ing', 'er', 'ers']) add(`${verb}l${ending}`, `${verb}${ending}`);
  for (const entry of listed(ISE_VERBS)) {
    const [british = '', american = british] = entry.split(':');
    for (const ending of ISE_ENDINGS) {
      add(`${british}iz${ending}`, `${american}iz${ending}`);
      add(`${british}is${ending}`, `${american}iz${ending}`);
    }
  }
  return pairs;
})();

const BRITISH_SPELLING: ReadonlyMap<string, string> = new Map(
  [...AMERICAN_SPELLING].map(([british, american]) => [american, british]),
);

const americanWord = (word: string): string => AMERICAN_SPELLING.get(word) ?? word;
const britishWord = (word: string): string => {
  const american = americanWord(word);
  return BRITISH_SPELLING.get(american) ?? american;
};

const respell = (normalised: string, spell: (word: string) => string): string =>
  normalised.split(' ').map(spell).join(' ');

/** A normalised meaning with every listed word in its British spelling: the form to compare. */
export const inBritish = (normalised: string): string => respell(normalised, britishWord);

/** The same in American spelling. */
export const inAmerican = (normalised: string): string => respell(normalised, americanWord);
