import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as EventoPuntatore,
} from 'react'
import type { Riquadro as RiquadroGradi } from '@shared/quiz'
import type { IndiceQuiz, LuogoQuiz, StratoCartina } from '@shared/quiz-domande'
import { lagoInOpzione, maiuscola } from '@shared/quiz-lingua'
import { urlBandiera } from '../bandiere'
import { caricaDatiQuiz } from '../dati'
import {
  anelliDi,
  caricaAcque,
  caricaGeometrie,
  caricaMondo,
  formaSotto,
  formaVicina,
  latoDi,
  piuVicino,
  proietta,
  proiezione,
  puntoDelNome,
  riquadroDi,
  unisciRiquadri,
  type LineeProiettate,
  type Luogo,
  type Mondo,
  type PuntoXY,
  type Riquadro,
  type Tratti,
} from './geometria'
import { senzaTaglio } from '@shared/topojson'
import { GIRO, formaDi, type FormaCartina } from './forme'
import type { NomeForte, NomePaese } from './nomi'
import { Pittore, type StatoPosto, type Vista } from './pittore'
import './Cartina.css'

/** Un punto da toccare che non sta nel riassunto: le città, che il browser chiede a Wikidata. */
export interface PuntoCartina {
  id: string
  lon: number
  lat: number
  nome: string
}

export interface EsitoCartina {
  giusta: string
  /** I posti che valevano come giusti: il Tirreno, per il Mediterraneo. */
  accettate: string[]
  /** Il posto toccato, o l'opzione scelta tradotta in un posto; null se non c'e'. */
  scelta: string | null
  /** Dove guardare: la risposta giusta e i posti della domanda. */
  luogo?: LuogoQuiz
}

interface Props {
  /** Da dove parte la vista la prima volta: poi resta dove la si lascia. */
  inquadra: RiquadroGradi
  /** Un posto da inquadrare al posto del riquadro: il paese della partita, per i fiumi d'Italia. */
  fuoco?: string
  /** Cosa si tocca; null per una cartina da guardare soltanto. */
  strato: StratoCartina | null
  /** I paesi della zona della partita (id della cartina): fuori si attenuano. Null e' tutto il mondo. */
  zona: ReadonlySet<string> | null
  /** Cosa si puo' toccare, fra i posti dello strato; null e' tutto. */
  toccabili: ReadonlySet<string> | null
  /** Accende quel che si puo' toccare: i fiumi, i laghi, i mari, i pallini delle città. */
  evidenzia: boolean
  /** I nomi dei paesi sempre: un aiuto per orientarsi, per fiumi, laghi e città. */
  nomiPaesi: boolean
  scelta: string | null
  /** Senza, la cartina si guarda e basta: e' la risposta gia' data. */
  onScegli?: (id: string) => void
  /** Da accendere mentre si risponde: il paese di cui si chiede l'oceano. */
  mostra?: readonly string[]
  esito?: EsitoCartina | null
  /** A risposta data, i nomi: la cartina smette di essere muta. */
  rivela: boolean
  punti?: readonly PuntoCartina[]
  etichetta: string
}

/** La proiezione e' una sola, per tutte le cartine. */
const p = proiezione()

type Geometrie = { fiumi: Map<string, Tratti>; laghi: Map<string, Tratti> }

const ZOOM_MASSIMO = 260
/** Il margine attorno a quel che si inquadra, in pixel: mezzo nome di lato, un nome sopra. */
const MARGINE_NOMI: readonly [number, number] = [56, 34]
/** Quanto posto prendono i bottoni dello zoom, sul lato destro. */
const LARGO_ZOOM = 48
/** Sotto questi pixel un dito che si sposta tocca, non trascina. */
const SOGLIA_TRASCINA = 7
/** La velocita' con cui il dito lascia la cartina si misura sugli ultimi millesimi. */
const SLANCIO_MS = 90
/** Quanto lontano da un dito si cerca un fiume, un lago o un pallino. */
const RAGGIO_TOCCO = 22

type TipoPosto = 'paese' | 'acqua' | 'fiume' | 'lago' | 'capitale' | 'citta'

/** Di che cosa e' un posto della cartina: "f:Q1653" e' il Danubio, "c:FR" la capitale della Francia. */
export function tipoDelPosto(id: string): TipoPosto | null {
  if (/^n\d+$/.test(id)) return 'paese'
  if (/^Q\d+$/.test(id)) return 'acqua'
  if (id.startsWith('f:')) return 'fiume'
  if (id.startsWith('l:')) return 'lago'
  if (id.startsWith('c:')) return 'capitale'
  if (id.startsWith('u:')) return 'citta'
  return null
}

/**
 * Quel che si ricava dalle geometrie, una volta per sessione: la cartina di una
 * domanda a scelta nasce a ogni risposta, e proiettare di nuovo il mondo ogni
 * volta la faceva comparire con uno scatto. La chiave sono i dati scaricati.
 */
const fatti = new WeakMap<object, Map<string, unknown>>()
function unaVolta<T>(dati: object, chiave: string, fai: () => T): T {
  let suoi = fatti.get(dati)
  if (!suoi) fatti.set(dati, (suoi = new Map()))
  if (!suoi.has(chiave)) suoi.set(chiave, fai())
  return suoi.get(chiave) as T
}

const formeDi = (luoghi: Luogo[]): FormaCartina[] =>
  unaVolta(luoghi, 'forme', () =>
    luoghi.map((l) => formaDi(proietta(l.id, anelliDi(l.poligoni), p, true))),
  )

/** I bordi dei mari, da tracciare: senza la riga del 180, che taglia in due il Pacifico. */
const contorniDi = (luoghi: Luogo[]): FormaCartina[] =>
  unaVolta(luoghi, 'contorni', () =>
    luoghi.map((l) => formaDi(proietta(l.id, anelliDi(l.poligoni).flatMap(senzaTaglio), p, false))),
  )

const trattiDi = (tratti: Map<string, Tratti>, prefisso: string, chiusi: boolean): FormaCartina[] =>
  unaVolta(tratti, 'forme', () =>
    [...tratti.values()].map((t) => formaDi(proietta(`${prefisso}${t.id}`, t.linee, p, chiusi))),
  )

/** Le coste, o i confini: tutte le linee in una forma, che si disegna con un tratto solo. */
const lineeDelMondo = (linee: Mondo['coste']): FormaCartina =>
  unaVolta(linee, 'linee', () => formaDi(proietta('', linee, p, false)))

/** Dove va il nome di ogni paese, e quanto e' grande la sua terra piu' grande: un arcipelago e' largo, ma e' mare. */
const ancoreDi = (paesi: Luogo[]) =>
  unaVolta(paesi, 'ancore', () =>
    paesi
      .map((l) => ({ id: l.id, xy: puntoDelNome(anelliDi(l.principali), p, true), r: piuGrande(l.principali) }))
      .filter((a): a is { id: string; xy: PuntoXY; r: Riquadro } => !!a.xy && !!a.r)
      .sort((a, b) => (b.r.x1 - b.r.x0) * (b.r.y1 - b.r.y0) - (a.r.x1 - a.r.x0) * (a.r.y1 - a.r.y0)),
  )

/** Il riquadro del poligono piu' grande: e' li' che va il nome. */
function piuGrande(poligoni: Luogo['poligoni']): Riquadro | null {
  const area = (r: Riquadro) => (r.x1 - r.x0) * (r.y1 - r.y0)
  return poligoni
    .map(([bordo]) => riquadroDi([bordo], p))
    .reduce((m, r) => (r && (!m || area(r) > area(m)) ? r : m), null)
}

const NIENTE: readonly never[] = []

/**
 * La cartina muta: il mondo senza nomi, da toccare con un dito.
 *
 * Si ingrandisce con due dita (o la rotella), si sposta trascinando — di lato
 * all'infinito, il mondo gira — e un tocco sceglie. Quel che si tocca e' chiaro,
 * il resto e' quieto: i mari, e i paesi fuori dalla zona della partita. Un tocco vicino a un paese piccolo, a un
 * fiume o a un pallino lo sceglie lo stesso: un dito e' largo come Malta. Il
 * posto scelto si colora e resta finché non se ne tocca un altro; la conferma
 * sta fuori, nella domanda.
 *
 * La cartina resta la stessa per tutta la partita, e con lei la vista, che e' di
 * chi gioca: lo zoom non cambia mai da solo. A risposta data il posto giusto si
 * accende di verde, quello sbagliato di rosso, e se il giusto e' fuori dallo
 * schermo la cartina si sposta quanto basta a vederlo, e li' resta.
 *
 * Qui stanno i dati, i gesti e che cosa inquadrare; a disegnare e' il
 * `Pittore`, e la vista e' sua: un gesto non passa dallo stato di React.
 */
export function Cartina(props: Props) {
  const { inquadra, fuoco, strato, zona, toccabili, scelta, onScegli, esito, rivela, punti, mostra, etichetta } = props
  const [ix, setIx] = useState<IndiceQuiz | null>(null)
  const [mondo, setMondo] = useState<Mondo | null>(null)
  const paesi = mondo?.paesi ?? null
  const [acque, setAcque] = useState<Luogo[] | null>(null)
  const [geo, setGeo] = useState<Geometrie | null>(null)
  const [errore, setErrore] = useState<string | null>(null)
  const [tentativo, setTentativo] = useState(0)

  // Cosa serve disegnare: lo strato che si tocca, e i posti di cui parla la domanda o la risposta.
  const tipi = useMemo(() => {
    const ids = [
      ...(mostra ?? []),
      ...(esito ? [esito.giusta, ...(esito.luogo?.giusti ?? []), ...(esito.luogo?.altri ?? [])] : []),
      ...(esito?.scelta ? [esito.scelta] : []),
    ]
    return new Set(ids.map(tipoDelPosto))
  }, [mostra, esito])
  const serveAcque = strato === 'acque' || tipi.has('acqua')
  const serveGeo = strato === 'fiumi' || strato === 'laghi' || tipi.has('fiume') || tipi.has('lago')

  useEffect(() => {
    let vivo = true
    setErrore(null)
    const sbaglia = (e: Error) => vivo && setErrore(e.message)
    caricaMondo()
      .then((m) => vivo && setMondo(m))
      .catch(sbaglia)
    caricaDatiQuiz()
      .then((i) => {
        if (!vivo) return
        setIx(i)
        if (serveGeo && i.dati.geo) {
          caricaGeometrie(i.dati.geo)
            .then((g) => vivo && setGeo(g))
            .catch(sbaglia)
        }
      })
      .catch(sbaglia)
    if (serveAcque) {
      caricaAcque()
        .then((a) => vivo && setAcque(a))
        .catch(sbaglia)
    }
    return () => {
      vivo = false
    }
  }, [serveAcque, serveGeo, tentativo])

  const contenitore = useRef<HTMLDivElement>(null)
  const [misura, setMisura] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const nodo = contenitore.current
    if (!nodo) return
    const osserva = new ResizeObserver(([voce]) => {
      const { width, height } = voce.contentRect
      setMisura({ w: Math.round(width), h: Math.round(height) })
    })
    osserva.observe(nodo)
    return () => osserva.disconnect()
  }, [])

  // Da lontano la cartina e' alta quanto lo schermo, e mai piu' stretta: il mondo non finisce, e non si ripete.
  const kMinimo = misura.w > 0 ? Math.max(misura.w / GIRO, misura.h / (p.basso - p.alto)) : 1

  /* ── I posti, proiettati una volta ── */

  const capitali = useMemo(
    () =>
      (ix?.dati.paesi ?? [])
        .filter((q) => q.cc && q.id !== 'VA')
        .map((q) => ({ id: `c:${q.id}`, lon: q.cc![0], lat: q.cc![1], nome: q.cap })),
    [ix],
  )
  const puntiLaghi = useMemo(
    () =>
      (ix?.dati.laghi ?? [])
        .filter((l) => !l.g && l.pt)
        .map((l) => ({ id: `l:${l.id}`, lon: l.pt![0], lat: l.pt![1], nome: lagoInOpzione(l.n) })),
    [ix],
  )
  const pallini: PuntoCartina[] = useMemo(() => {
    if (strato === 'capitali' || tipi.has('capitale')) return capitali
    if (strato === 'citta' || tipi.has('citta')) return [...(punti ?? [])]
    if (strato === 'laghi' || tipi.has('lago')) return puntiLaghi
    return []
  }, [strato, tipi, capitali, punti, puntiLaghi])

  const formePaesi = useMemo(() => (paesi ? formeDi(paesi) : NIENTE), [paesi])
  const coste = useMemo(() => (mondo ? lineeDelMondo(mondo.coste) : null), [mondo])
  const confini = useMemo(() => (mondo ? lineeDelMondo(mondo.confini) : null), [mondo])
  const formeAcque = useMemo(() => (acque ? formeDi(acque) : NIENTE), [acque])
  const contorniAcque = useMemo(() => (acque ? contorniDi(acque) : NIENTE), [acque])
  const formeFiumi = useMemo(() => (geo ? trattiDi(geo.fiumi, 'f:', false) : NIENTE), [geo])
  const formeLaghi = useMemo(() => (geo ? trattiDi(geo.laghi, 'l:', true) : NIENTE), [geo])
  const palliniCarta = useMemo(() => {
    const dentro = strato && strato !== 'paesi' && strato !== 'acque' ? toccabili : null
    return pallini.map((q) => {
      const [x, y] = p.punto(q.lon, q.lat)
      return { id: q.id, x, y, fuori: !!dentro && !dentro.has(q.id) }
    })
  }, [pallini, strato, toccabili])
  /** I paesi con il loro nome italiano, dal piu' grande. */
  const nomiTuttiIPaesi = useMemo((): NomePaese[] => {
    if (!paesi || !ix) return []
    const nomi = new Map(ix.dati.paesi.filter((q) => q.num).map((q) => [`n${q.num}`, q.n]))
    return ancoreDi(paesi).flatMap((a) => {
      const testo = nomi.get(a.id)
      return testo ? [{ id: a.id, xy: a.xy, testo, largo: a.r.x1 - a.r.x0 }] : []
    })
  }, [paesi, ix])

  /** Per i tocchi: le forme e i punti fra cui si sceglie, solo quelli che si toccano. */
  const perTocchi = useMemo((): LineeProiettate[] => {
    const vale = (x: { id: string }) => !toccabili || toccabili.has(x.id)
    const puntiDi = (voci: PuntoCartina[]) =>
      voci.filter(vale).map((q) => proietta(q.id, [[[q.lon, q.lat]]], p, false))
    if (strato === 'fiumi') return formeFiumi.filter(vale)
    if (strato === 'laghi') return [...formeLaghi.filter(vale), ...puntiDi(puntiLaghi)]
    if (strato === 'capitali' || strato === 'citta') return puntiDi(pallini)
    return []
  }, [strato, formeFiumi, formeLaghi, puntiLaghi, pallini, toccabili])
  const formeDaToccare = useMemo((): readonly FormaCartina[] => {
    const forme = strato === 'paesi' ? formePaesi : strato === 'acque' ? formeAcque : NIENTE
    return toccabili ? forme.filter((f) => toccabili.has(f.id)) : forme
  }, [strato, formePaesi, formeAcque, toccabili])

  /* ── La vista ── */

  const carta = useRef<HTMLCanvasElement>(null)
  const vivo = useRef<HTMLCanvasElement>(null)
  const accesi = useRef<HTMLCanvasElement>(null)
  const nomi = useRef<HTMLCanvasElement>(null)
  const pillole = useRef<HTMLDivElement>(null)
  const pittore = useRef<Pittore | null>(null)
  useLayoutEffect(() => {
    const mio = new Pittore(
      contenitore.current!,
      { carta: carta.current!, accesi: accesi.current!, vivo: vivo.current!, nomi: nomi.current! },
      pillole.current!,
      p,
    )
    pittore.current = mio
    return () => {
      mio.chiudi()
      pittore.current = null
    }
  }, [])

  const limita = useCallback(
    (n: Vista): Vista => {
      const k = Math.min(ZOOM_MASSIMO, Math.max(kMinimo, n.k))
      // Di lato il mondo gira; sopra e sotto finisce, e lo schermo non ne esce.
      const f = k / n.k
      const x = misura.w / 2 - (misura.w / 2 - n.x) * f
      const y = misura.h / 2 - (misura.h / 2 - n.y) * f
      return { k, x, y: Math.max(misura.h - p.basso * k, Math.min(-p.alto * k, y)) }
    },
    [kMinimo, misura.w, misura.h],
  )

  /**
   * La vista che mostra un riquadro, con un'ampiezza minima e un margine in
   * pixel: un posto sul bordo del riquadro ha il nome a meta' fuori, se il
   * margine e' solo una percentuale.
   */
  const vistaSu = useCallback(
    (r: Riquadro, minimo: number): Vista => {
      const cx = (r.x0 + r.x1) / 2
      const cy = (r.y0 + r.y1) / 2
      const w = Math.max(r.x1 - r.x0, minimo)
      const h = Math.max(r.y1 - r.y0, minimo * 0.6)
      const lato = (schermo: number, margine: number) => Math.max(schermo * 0.6, schermo - 2 * margine)
      const k = Math.min(lato(misura.w, MARGINE_NOMI[0]) / w, lato(misura.h, MARGINE_NOMI[1]) / h)
      return limita({ k, x: misura.w / 2 - cx * k, y: misura.h / 2 - cy * k })
    },
    [misura.w, misura.h, limita],
  )

  /** Il riquadro di un posto della cartina, per andarci sopra. */
  const riquadroPosto = useCallback(
    (id: string): Riquadro | null => {
      const tipo = tipoDelPosto(id)
      if (tipo === 'paese') {
        const l = paesi?.find((x) => x.id === id)
        return l ? riquadroDi(anelliDi(l.principali), p) : null
      }
      if (tipo === 'acqua') {
        const l = acque?.find((x) => x.id === id)
        return l ? riquadroDi(anelliDi(l.poligoni), p) : null
      }
      if (tipo === 'fiume') {
        const t = geo?.fiumi.get(id.slice(2))
        return t ? riquadroDi(t.linee, p) : null
      }
      if (tipo === 'lago') {
        const t = geo?.laghi.get(id.slice(2))
        if (t) return riquadroDi(t.linee, p)
      }
      const q = [...capitali, ...(punti ?? []), ...puntiLaghi].find((x) => x.id === id)
      if (!q) return null
      const [x, y] = p.punto(q.lon, q.lat)
      return { x0: x - 1, y0: y - 1, x1: x + 1, y1: y + 1 }
    },
    [paesi, acque, geo, capitali, punti, puntiLaghi],
  )

  /**
   * Cosa inquadra una cartina che nasce con la risposta: la risposta e la scelta, e con i nomi
   * anche i posti della domanda — ma non se allargano troppo: la Russia intorno
   * al Volga farebbe del fiume un filo. Restano nei nomi, se ci stanno.
   */
  const riquadroEsito = useCallback(
    (e: EsitoCartina): Riquadro | null => {
      const giusti = e.luogo?.giusti.length ? e.luogo.giusti : [e.giusta]
      const cuore = unisciRiquadri([...giusti, ...(e.scelta ? [e.scelta] : [])].map(riquadroPosto), p)
      if (!rivela || !e.luogo?.altri?.length) return cuore
      const tutto = unisciRiquadri([cuore, ...e.luogo.altri.map(riquadroPosto)], p)
      return cuore && tutto && latoDi(tutto) > 3 * Math.max(latoDi(cuore), 20) ? cuore : tutto
    },
    [riquadroPosto, rivela],
  )

  const riquadroZona = useMemo((): Riquadro => {
    const [o, s, e, n] = inquadra
    const [x0, y0] = p.punto(o, n)
    const [, y1] = p.punto(e, s)
    // La larghezza dai gradi: un riquadro che arriva al 180, o lo passa, resta intero.
    return { x0, y0, x1: x0 + (e - o), y1 }
  }, [inquadra])

  const riquadroIniziale = useCallback((): Riquadro => {
    const r = fuoco ? riquadroPosto(fuoco) : null
    return r ?? riquadroZona
  }, [fuoco, riquadroPosto, riquadroZona])

  const pronta =
    !!paesi && !!ix && (!serveAcque || !!acque) && (!serveGeo || !!geo || !ix.dati.geo) && misura.w > 0 && misura.h > 0

  // La prima vista: la zona della partita, o — per una cartina che nasce con la
  // risposta, quella delle domande a scelta — il posto della risposta.
  useEffect(() => {
    if (!pronta || !pittore.current || pittore.current.meta) return
    const daGuardare = esito ? riquadroEsito(esito) : null
    pittore.current.vai(daGuardare ? vistaSu(daGuardare, 22) : vistaSu(riquadroIniziale(), 6))
  }, [pronta, esito, riquadroEsito, riquadroIniziale, vistaSu])

  // Se cambia la misura, la vista tiene il centro e lo zoom.
  const misuraPrima = useRef(misura)
  useEffect(() => {
    const prima = misuraPrima.current
    misuraPrima.current = misura
    if (prima.w === misura.w && prima.h === misura.h) return
    pittore.current?.ridimensiona(misura.w, misura.h)
    const attuale = pittore.current?.meta
    if (!attuale || prima.w === 0) return
    pittore.current!.vai(
      limita({ k: attuale.k, x: attuale.x + (misura.w - prima.w) / 2, y: attuale.y + (misura.h - prima.h) / 2 }),
    )
  }, [misura, limita])

  /**
   * Porta un posto dentro lo schermo, se non c'e' gia': spostandosi quel tanto
   * che basta, e senza mai cambiare lo zoom. Dei riquadri il primo che ci sta.
   */
  const mostraPosti = useCallback(
    (riquadri: ReadonlyArray<Riquadro | null>) => {
      const v = pittore.current?.meta
      const buoni = riquadri.filter((r): r is Riquadro => r !== null)
      if (!v || buoni.length === 0) return
      const [mx, my] = [Math.min(MARGINE_NOMI[0], misura.w * 0.18), Math.min(MARGINE_NOMI[1], misura.h * 0.2)]
      // A destra ci sono i bottoni dello zoom, che coprirebbero il nome.
      const libero = misura.w - Math.min(LARGO_ZOOM, misura.w * 0.14)
      const ciSta = (r: Riquadro) => (r.x1 - r.x0) * v.k <= libero - 2 * mx && (r.y1 - r.y0) * v.k <= misura.h - 2 * my
      const r = buoni.find(ciSta) ?? buoni[buoni.length - 1]
      // Quanto spostarsi su un asse; un posto piu' grande dello schermo basta che abbia il centro in vista.
      const passo = (da: number, a: number, schermo: number, margine: number) => {
        const centro = (da + a) / 2
        if (a - da > schermo - 2 * margine) return centro > margine && centro < schermo - margine ? 0 : schermo / 2 - centro
        return da < margine ? margine - da : a > schermo - margine ? schermo - margine - a : 0
      }
      const giro = GIRO * Math.round(((misura.w / 2 - v.x) / v.k - (r.x0 + r.x1) / 2) / GIRO)
      const dx = passo((r.x0 + giro) * v.k + v.x, (r.x1 + giro) * v.k + v.x, libero, mx)
      const dy = passo(r.y0 * v.k + v.y, r.y1 * v.k + v.y, misura.h, my)
      if (dx !== 0 || dy !== 0) pittore.current!.vai(limita({ k: v.k, x: v.x + dx, y: v.y + dy }), true)
    },
    [limita, misura.w, misura.h],
  )

  // A risposta data il posto giusto deve vedersi, con quello scelto se ci stanno insieme. E alla domanda
  // dopo la cartina resta li': tornando dov'era, o cambiando zoom, si muoveva da sola a ogni "Avanti".
  const esitoPrima = useRef<EsitoCartina | null | undefined>(esito)
  useEffect(() => {
    const prima = esitoPrima.current
    if (!pronta || !pittore.current?.meta) return
    esitoPrima.current = esito
    if (!esito || prima) return
    const giusti = unisciRiquadri((esito.luogo?.giusti.length ? esito.luogo.giusti : [esito.giusta]).map(riquadroPosto), p)
    const scelto = esito.scelta ? riquadroPosto(esito.scelta) : null
    mostraPosti([scelto && giusti ? unisciRiquadri([giusti, scelto], p) : null, giusti])
  }, [esito, pronta, riquadroPosto, mostraPosti])

  // Il paese di cui si chiede qualcosa: e' nella domanda, quindi si deve vedere.
  useEffect(() => {
    if (pronta && !esito && mostra?.length) mostraPosti([unisciRiquadri(mostra.map(riquadroPosto), p)])
    // Solo quando cambia la domanda: spostandosi, chi gioca se ne puo' andare.
  }, [pronta, mostra]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Toccare, trascinare, ingrandire ── */

  const puntatori = useRef(new Map<number, { x: number; y: number }>())
  const gesto = useRef<{
    inizio: { x: number; y: number }
    trascina: boolean
    pizzico: { distanza: number; centro: { x: number; y: number }; v: Vista } | null
    v: Vista
    /** Gli ultimi passi del dito: con che velocita' la lascia. */
    passi: Array<{ x: number; y: number; t: number }>
    /** Dov'e' la cartina nella pagina, misurata quando il dito si posa: a ogni passo costerebbe. */
    rett: DOMRect
  } | null>(null)

  /** Ingrandisce di `fattore` tenendo fermo il punto dello schermo (px, py). */
  const ingrandisci = useCallback(
    (da: Vista, fattore: number, px: number, py: number): Vista => {
      const k = Math.min(ZOOM_MASSIMO, Math.max(kMinimo, da.k * fattore))
      const f = k / da.k
      return limita({ k, x: px - (px - da.x) * f, y: py - (py - da.y) * f })
    },
    [limita, kMinimo],
  )

  const luogoSotto = useCallback(
    (clientX: number, clientY: number, preciso = false): string | null => {
      const v = pittore.current?.vista
      if (!v || !strato) return null
      const rett = contenitore.current!.getBoundingClientRect()
      const x = (clientX - rett.left - v.x) / v.k
      const y = (clientY - rett.top - v.y) / v.k
      if (strato === 'paesi' || strato === 'acque') {
        return preciso ? formaSotto(x, y, formeDaToccare) : formaVicina(x, y, v.k, formeDaToccare)
      }
      return preciso ? null : piuVicino(x, y, RAGGIO_TOCCO / v.k, perTocchi)
    },
    [strato, formeDaToccare, perTocchi],
  )

  const giu = (e: EventoPuntatore<HTMLDivElement>) => {
    const v = pittore.current?.vista
    if (!v) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const rett = gesto.current?.rett ?? e.currentTarget.getBoundingClientRect()
    puntatori.current.set(e.pointerId, { x: e.clientX - rett.left, y: e.clientY - rett.top })
    // Un volo in corso si ferma dov'e': da li' la cartina la porta il dito.
    pittore.current!.vai(v)
    const tocchi = [...puntatori.current.values()]
    if (tocchi.length === 1) {
      gesto.current = { inizio: tocchi[0], trascina: false, pizzico: null, v, passi: [], rett }
    } else if (tocchi.length === 2 && gesto.current) {
      const [a, b] = tocchi
      gesto.current.pizzico = {
        distanza: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        centro: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        v,
      }
      gesto.current.trascina = true
    }
  }

  const muovi = (e: EventoPuntatore<HTMLDivElement>) => {
    const g = gesto.current
    if (!puntatori.current.has(e.pointerId) || !g) {
      if (e.pointerType === 'mouse' && onScegli) pittore.current?.sfiora(luogoSotto(e.clientX, e.clientY, true))
      return
    }
    puntatori.current.set(e.pointerId, { x: e.clientX - g.rett.left, y: e.clientY - g.rett.top })
    const tocchi = [...puntatori.current.values()]
    if (g.pizzico && tocchi.length >= 2) {
      const [a, b] = tocchi
      const distanza = Math.hypot(a.x - b.x, a.y - b.y)
      const centro = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const z = ingrandisci(g.pizzico.v, distanza / g.pizzico.distanza, g.pizzico.centro.x, g.pizzico.centro.y)
      pittore.current?.vai(limita({ ...z, x: z.x + centro.x - g.pizzico.centro.x, y: z.y + centro.y - g.pizzico.centro.y }))
      return
    }
    const [p0] = tocchi
    const dx = p0.x - g.inizio.x
    const dy = p0.y - g.inizio.y
    if (!g.trascina && Math.hypot(dx, dy) > SOGLIA_TRASCINA) g.trascina = true
    if (!g.trascina) return
    pittore.current?.vai(limita({ ...g.v, x: g.v.x + dx, y: g.v.y + dy }))
    g.passi = [...g.passi.filter((q) => e.timeStamp - q.t < SLANCIO_MS), { ...p0, t: e.timeStamp }]
  }

  const su = (e: EventoPuntatore<HTMLDivElement>) => {
    const g = gesto.current
    const v = pittore.current?.vista
    puntatori.current.delete(e.pointerId)
    if (puntatori.current.size === 1 && g?.pizzico && v) {
      // Da due dita a una: si riparte a trascinare da dov'e' adesso.
      const [resto] = puntatori.current.values()
      gesto.current = { inizio: resto, trascina: true, pizzico: null, v, passi: [], rett: g.rett }
      return
    }
    if (puntatori.current.size > 0) return
    gesto.current = null
    const passi = g?.passi.filter((q) => e.timeStamp - q.t < SLANCIO_MS) ?? []
    if (passi.length > 1 && e.type !== 'pointercancel') {
      const [primo, ultimo] = [passi[0], passi[passi.length - 1]]
      const dt = Math.max(8, ultimo.t - primo.t)
      pittore.current?.lancia((ultimo.x - primo.x) / dt, (ultimo.y - primo.y) / dt, limita)
    }
    // Un tocco che il telefono si riprende (`pointercancel`) non sceglie niente.
    if (!g || g.trascina || !onScegli || e.type === 'pointercancel') return
    const id = luogoSotto(e.clientX, e.clientY)
    if (id) onScegli(id)
  }

  /**
   * La rotella e il trackpad. Una rotella vera, o due dita che scorrono,
   * ingrandiscono come in tutte le cartine; il pizzico del trackpad arriva come
   * una rotella con il ctrl (Chrome, Firefox, Edge), con passi molto piu'
   * piccoli, e per questo ha un'altra misura. Safari invece manda i suoi
   * GestureEvent, con la scala. React ascolta la rotella come passiva e non la
   * puo' fermare: il pizzico ingrandiva la pagina intera, e la cartina restava
   * com'era. Per questo gli ascoltatori stanno sul nodo, senza `passive`.
   */
  const zoomDa = useRef<{
    rotella: (e: WheelEvent) => void
    gesto: (fattore: number, cx: number, cy: number) => void
  } | null>(null)
  zoomDa.current = {
    rotella: (e) => {
      const attuale = pittore.current?.vista
      if (!attuale) return
      const rett = contenitore.current!.getBoundingClientRect()
      // Firefox con una rotella vera conta in righe, o in pagine.
      const passo = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rett.height : 1
      const sensibilita = e.ctrlKey ? 0.01 : 0.0016
      const fattore = Math.exp(-e.deltaY * passo * sensibilita)
      pittore.current!.vai(ingrandisci(attuale, fattore, e.clientX - rett.left, e.clientY - rett.top))
    },
    gesto: (fattore, cx, cy) => {
      const attuale = pittore.current?.vista
      if (!attuale) return
      const rett = contenitore.current!.getBoundingClientRect()
      pittore.current!.vai(ingrandisci(attuale, fattore, cx - rett.left, cy - rett.top))
    },
  }
  useEffect(() => {
    const nodo = contenitore.current
    if (!nodo) return
    let scala = 1
    let inGesto = false
    const rotella = (e: WheelEvent) => {
      e.preventDefault()
      // Durante un pizzico di Safari una rotella con il ctrl sarebbe lo stesso gesto due volte.
      if (!(inGesto && e.ctrlKey)) zoomDa.current?.rotella(e)
    }
    const inizio = (e: Event) => {
      e.preventDefault()
      inGesto = true
      scala = 1
    }
    const cambio = (e: Event) => {
      e.preventDefault()
      const g = e as Event & { scale: number; clientX: number; clientY: number }
      // Sul telefono il pizzico lo seguono gia' i puntatori, due dita: il gesto di Safari lo farebbe doppio.
      if (puntatori.current.size === 0 && scala > 0) zoomDa.current?.gesto(g.scale / scala, g.clientX, g.clientY)
      scala = g.scale
    }
    const fine = (e: Event) => {
      e.preventDefault()
      inGesto = false
    }
    nodo.addEventListener('wheel', rotella, { passive: false })
    nodo.addEventListener('gesturestart', inizio)
    nodo.addEventListener('gesturechange', cambio)
    nodo.addEventListener('gestureend', fine)
    return () => {
      nodo.removeEventListener('wheel', rotella)
      nodo.removeEventListener('gesturestart', inizio)
      nodo.removeEventListener('gesturechange', cambio)
      nodo.removeEventListener('gestureend', fine)
    }
  }, [])

  const bottone = (fattore: number) => {
    const v = pittore.current?.meta
    if (!v) return
    pittore.current!.vai(
      fattore === 0 ? vistaSu(riquadroIniziale(), 6) : ingrandisci(v, fattore, misura.w / 2, misura.h / 2),
      true,
    )
  }

  /* ── I posti accesi, e i nomi ── */

  const stati = useMemo(() => {
    const m = new Map<string, StatoPosto>()
    // Dal meno importante: chi viene dopo prende il posto.
    for (const id of mostra ?? []) m.set(id, 'mostra')
    if (!esito) {
      if (scelta) m.set(scelta, 'scelta')
      return m
    }
    if (rivela) for (const id of esito.luogo?.altri ?? []) m.set(id, 'altro')
    if (esito.scelta) m.set(esito.scelta, 'sbagliata')
    for (const id of esito.accettate) m.set(id, 'accettata')
    for (const id of [esito.giusta, ...(esito.luogo?.giusti ?? [])]) m.set(id, 'giusta')
    return m
  }, [esito, scelta, rivela, mostra])

  /** A risposta data, i nomi dei posti della domanda, con la bandiera dei paesi. */
  const nomiForti = useMemo((): NomeForte[] => {
    if (!pronta || !ix || !esito || !rivela) return []
    const giusti = esito.luogo?.giusti.length ? esito.luogo.giusti : [esito.giusta]
    const ids = new Set(giusti)
    if (esito.scelta && !esito.accettate.includes(esito.scelta)) ids.add(esito.scelta)
    for (const id of esito.luogo?.altri ?? []) ids.add(id)
    return [...ids].flatMap((id) => {
      const nome = nomeDi(id, { ix, paesi, acque, geo, pallini })
      if (!nome) return []
      const stato = stati.get(id) ?? 'altro'
      // I paesi di contorno il nome lo tengono dentro: sopra va quello che non deve coprire la risposta.
      const r = stato === 'altro' && paesi ? ancoreDi(paesi).find((a) => a.id === id)?.r : undefined
      return [{ ...nome, ...(r && { sopra: null, largo: r.x1 - r.x0 }), id, classe: ` is-${stato}` }]
    })
  }, [pronta, ix, esito, rivela, paesi, acque, geo, pallini, stati])
  const nomiPaesi = props.nomiPaesi || (!!esito && rivela) ? nomiTuttiIPaesi : NIENTE

  // Dopo ogni render che cambia qualcosa, quel che c'e' da disegnare: il gesto non passa di qui.
  const { evidenzia } = props
  useLayoutEffect(() => {
    if (!pronta) return
    pittore.current?.ridimensiona(misura.w, misura.h)
    pittore.current?.imposta({
      strato,
      evidenzia,
      paesi: formePaesi,
      coste,
      confini,
      acque: formeAcque,
      contorniAcque,
      laghi: formeLaghi,
      fiumi: formeFiumi,
      pallini: palliniCarta,
      zona,
      toccabili,
      stati,
      nomiForti,
      nomiPaesi,
    })
    if (!onScegli) pittore.current?.sfiora(null)
  }, [
    pronta,
    misura.w,
    misura.h,
    strato,
    evidenzia,
    formePaesi,
    coste,
    confini,
    formeAcque,
    contorniAcque,
    formeLaghi,
    formeFiumi,
    palliniCarta,
    zona,
    toccabili,
    stati,
    nomiForti,
    nomiPaesi,
    onScegli,
  ])

  return (
    <div
      ref={contenitore}
      className={`cartina${onScegli ? ' is-attiva' : ''}`}
      role="application"
      aria-label={etichetta}
      onPointerDown={giu}
      onPointerMove={muovi}
      onPointerUp={su}
      onPointerCancel={su}
      onPointerLeave={() => pittore.current?.sfiora(null)}
    >
      <div className="cartina__fogli" hidden={!pronta || !!errore} aria-hidden="true">
        <canvas ref={carta} />
        <canvas ref={accesi} />
        <canvas ref={vivo} />
        <canvas ref={nomi} />
        <div ref={pillole} className="cartina__nomi">
          {nomiForti.map((n) => (
            <span key={n.id} className={`cartina__nome${n.classe}`}>
              {n.bandiera && <img src={urlBandiera(n.bandiera, 40)} alt="" />}
              {n.testo}
            </span>
          ))}
        </div>
      </div>
      {errore ? (
        <div className="cartina__avviso">
          <p>{errore}</p>
          <button type="button" className="cartina__riprova" onClick={() => setTentativo((n) => n + 1)}>
            Riprova
          </button>
        </div>
      ) : !pronta ? (
        <div className="cartina__avviso is-attesa" aria-live="polite">
          Apro la cartina…
        </div>
      ) : (
        <div className="cartina__zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" aria-label="Ingrandisci" onClick={() => bottone(1.8)}>
            +
          </button>
          <button type="button" aria-label="Rimpicciolisci" onClick={() => bottone(1 / 1.8)}>
            −
          </button>
          <button type="button" aria-label="Torna alla zona della partita" onClick={() => bottone(0)}>
            ⤢
          </button>
        </div>
      )}
    </div>
  )
}

/** Il nome di un posto e dove scriverlo; null se la cartina non sa dov'e'. */
function nomeDi(
  id: string,
  { ix, paesi, acque, geo, pallini }: {
    ix: IndiceQuiz
    paesi: Luogo[] | null
    acque: Luogo[] | null
    geo: Geometrie | null
    pallini: readonly PuntoCartina[]
  },
): Omit<NomeForte, 'id' | 'classe'> | null {
  const nome = (xy: PuntoXY | null | undefined, testo: string | undefined, sopra: number | null, bandiera?: string) =>
    xy && testo ? { xy, testo, sopra, bandiera } : null
  switch (tipoDelPosto(id)) {
    case 'paese': {
      const q = ix.dati.paesi.find((x) => x.num && `n${x.num}` === id)
      const a = paesi && ancoreDi(paesi).find((x) => x.id === id)
      return nome(a?.xy, q?.n, a ? a.xy[1] - a.r.y0 : 0, q?.id.toLowerCase())
    }
    case 'acqua': {
      const l = acque?.find((x) => x.id === id)
      const xy = l && puntoDelNome(anelliDi(l.poligoni), p, true)
      const r = l && piuGrande(l.poligoni)
      return nome(xy, ix.acque.get(id)?.n ?? l?.nome, xy && r ? xy[1] - r.y0 : null)
    }
    case 'fiume': {
      const t = geo?.fiumi.get(id.slice(2))
      // Sopra la linea: il nome sul fiume lo coprirebbe proprio dove lo si guarda.
      return nome(
        t && puntoDelNome(t.linee, p, false),
        maiuscola(ix.dati.fiumi.find((f) => f.id === id.slice(2))?.n ?? ''),
        0,
      )
    }
    case 'lago': {
      const t = geo?.laghi.get(id.slice(2))
      const l = ix.dati.laghi.find((x) => x.id === id.slice(2))
      const xy = t ? puntoDelNome(t.linee, p, true) : l?.pt ? p.punto(l.pt[0], l.pt[1]) : null
      const r = t && riquadroDi(t.linee, p)
      return nome(xy, l && lagoInOpzione(l.n), r && xy ? xy[1] - r.y0 : 0)
    }
    default: {
      const q = pallini.find((x) => x.id === id)
      return nome(q && p.punto(q.lon, q.lat), q?.nome, 0)
    }
  }
}
