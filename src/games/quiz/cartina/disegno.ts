/**
 * Il disegno della carta, su un canvas qualunque: quello della pagina, o quello
 * del Web Worker che la fa nitida (`disegno.worker.ts`). Per questo qui non c'e'
 * niente della pagina: i colori arrivano gia' letti, il mondo come numeri.
 */

import { aggiungi, type Foglio, type FormaCartina } from './forme'

export type Penna = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** I bordi del mondo e i paralleli del reticolo, in coordinate della cartina. */
export interface RiquadroMondo {
  ovest: number
  est: number
  alto: number
  basso: number
  paralleli: number[]
}

export interface PallinoCartina {
  id: string
  x: number
  y: number
  /** Fuori da quel che si tocca: piu' piccolo e sbiadito. */
  fuori: boolean
}

/** Quel che c'e' sulla carta. */
export interface Carta {
  mondo: RiquadroMondo
  strato: string | null
  evidenzia: boolean
  paesi: readonly FormaCartina[]
  coste: FormaCartina | null
  confini: FormaCartina | null
  acque: readonly FormaCartina[]
  laghi: readonly FormaCartina[]
  fiumi: readonly FormaCartina[]
  pallini: readonly PallinoCartina[]
  /** I paesi della zona della partita: gli altri si attenuano. Null e' tutto il mondo. */
  zona: ReadonlySet<string> | null
  toccabili: ReadonlySet<string> | null
}

export const TOKEN = {
  fuori: '--carta-fuori',
  mare: '--carta-mare',
  reticolo: '--carta-reticolo',
  riva: '--carta-riva',
  terra: '--carta-terra',
  terraFuori: '--carta-terra-fuori',
  tinta0: '--carta-tinta-0',
  tinta1: '--carta-tinta-1',
  tinta2: '--carta-tinta-2',
  tinta3: '--carta-tinta-3',
  tinta4: '--carta-tinta-4',
  confine: '--carta-confine',
  costa: '--carta-costa',
  lago: '--carta-lago',
  fiume: '--carta-fiume',
  fiumeSpento: '--carta-fiume-spento',
  pallino: '--carta-pallino',
  scelta: '--carta-scelta',
  giusta: '--carta-giusta',
  sbagliata: '--carta-sbagliata',
  bordo: '--carta-bordo',
  nome: '--carta-nome',
  alone: '--carta-alone',
} as const

export type Colori = Record<keyof typeof TOKEN, string>

/** Piu' forme in un tracciato solo: una chiamata per colore, e non una per paese. */
export function insieme(forme: readonly FormaCartina[], f: Foglio): Path2D {
  const t = new Path2D()
  for (const forma of forme) aggiungi(t, forma, f)
  return t
}

/** I pallini di capitali e città: tondi sempre della stessa misura, a ogni scala. */
export function tondi(pallini: readonly PallinoCartina[], raggio: number, f: Foglio): Path2D {
  const t = new Path2D()
  for (const q of pallini) {
    const x = q.x * f.k + f.x
    const y = q.y * f.k + f.y
    if (x < -10 || y < -10 || x > f.w + 10 || y > f.h + 10) continue
    t.moveTo(x + raggio, y)
    t.arc(x, y, raggio, 0, Math.PI * 2)
  }
  return t
}

/** Pulisce il foglio, e da qui in poi si disegna in pixel della pagina. */
export function pulisci(g: Penna, f: Foglio): void {
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
  g.clearRect(0, 0, g.canvas.width, g.canvas.height)
  g.setTransform(f.punti, 0, 0, f.punti, 0, 0)
}

/** Quanto e' grande l'immagine di un foglio, in pixel veri. */
export const pixelDi = (f: Foglio): [number, number] => [Math.round(f.w * f.punti), Math.round(f.h * f.punti)]

/** Fuori dal mondo non si disegna: i pezzi oltre il taglio stanno gia' dall'altra parte. */
export function ritaglia(g: Penna, p: RiquadroMondo, f: Foglio): void {
  g.beginPath()
  g.rect(p.ovest * f.k + f.x, p.alto * f.k + f.y, (p.est - p.ovest) * f.k, (p.basso - p.alto) * f.k)
  g.clip()
}

/** Il contorno di un adesivo: il filo d'inchiostro, e dentro il bordo bianco. Il colore ci va sopra. */
export function bordoAdesivo(g: Penna, t: Path2D, spesso: number, colori: Colori): void {
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.strokeStyle = colori.costa
  g.lineWidth = spesso + 3.5
  g.stroke(t)
  g.strokeStyle = colori.bordo
  g.lineWidth = spesso
  g.stroke(t)
}

/** La carta: il mare con il reticolo, le terre, i laghi, i fiumi e i pallini. Non sa niente della partita. */
export function disegnaCarta(g: Penna, c: Carta, f: Foglio, colori: Colori): void {
  const p = c.mondo
  pulisci(g, f)
  g.save()
  ritaglia(g, p, f)
  g.fillStyle = colori.mare
  g.fillRect(0, 0, f.w, f.h)

  // Meridiani e paralleli ogni trenta gradi, come sugli atlanti: sul mare si capisce dove si e'.
  g.beginPath()
  for (let x = Math.ceil(p.ovest / 30) * 30; x <= p.est; x += 30) {
    g.moveTo(x * f.k + f.x, 0)
    g.lineTo(x * f.k + f.x, f.h)
  }
  for (const parallelo of p.paralleli) {
    const y = parallelo * f.k + f.y
    g.moveTo(0, y)
    g.lineTo(f.w, y)
  }
  g.strokeStyle = colori.reticolo
  g.lineWidth = 0.7
  g.stroke()

  // Con le evidenze, i mari che si possono toccare hanno un velo e un contorno.
  if (c.strato === 'acque' && c.evidenzia) {
    const mari = insieme(c.acque.filter((a) => !c.toccabili || c.toccabili.has(a.id)), f)
    g.fillStyle = g.strokeStyle = colori.scelta
    g.globalAlpha = 0.06
    g.fill(mari)
    g.globalAlpha = 0.32
    g.lineWidth = 0.8
    g.setLineDash([3, 3])
    g.stroke(mari)
    g.setLineDash([])
    g.globalAlpha = 1
  }

  // Le terre, un tracciato per colore: la riva sotto tutte, poi le tinte, poi i confini interi.
  const perColore = new Map<string, FormaCartina[]>()
  for (const paese of c.paesi) {
    const colore =
      c.zona && !c.zona.has(paese.id)
        ? colori.terraFuori
        : (colori[`tinta${paese.tinta}` as keyof Colori] ?? colori.terra)
    const gia = perColore.get(colore)
    if (gia) gia.push(paese)
    else perColore.set(colore, [paese])
  }
  const tinte = [...perColore].map(([colore, paesi]) => ({ colore, tracciato: insieme(paesi, f) }))
  // Coste e confini si tracciano una volta sola, e la riva solo lungo le coste: i contorni sono il
  // pezzo del disegno che costa di piu'.
  const coste = insieme(c.coste ? [c.coste] : [], f)
  const confini = insieme(c.confini ? [c.confini] : [], f)
  g.lineJoin = f.svelto ? 'bevel' : 'round'
  g.lineCap = f.svelto ? 'butt' : 'round'
  g.strokeStyle = colori.riva
  g.lineWidth = 5
  g.stroke(coste)
  // I capi tondi restano nel disegno nitido: un'isola piu' piccola di un pixel e' una linea lunga zero, un puntino.
  g.lineJoin = 'bevel'
  for (const t of tinte) {
    g.fillStyle = t.colore
    g.fill(t.tracciato)
  }
  g.strokeStyle = colori.confine
  g.lineWidth = 0.8
  g.stroke(confini)
  g.strokeStyle = colori.costa
  g.lineWidth = 1.1
  g.stroke(coste)

  if (c.laghi.length > 0) {
    const accesi = (l: FormaCartina) => c.strato === 'laghi' && c.evidenzia && (!c.toccabili || c.toccabili.has(l.id))
    const spenti = insieme(c.laghi.filter((l) => !accesi(l)), f)
    g.fillStyle = colori.lago
    g.strokeStyle = colori.costa
    g.lineWidth = 0.6
    g.fill(spenti)
    g.stroke(spenti)
    const daToccare = insieme(c.laghi.filter(accesi), f)
    g.fill(daToccare)
    g.fillStyle = g.strokeStyle = colori.fiume
    g.lineWidth = 1.4
    g.globalAlpha = 0.45
    g.fill(daToccare)
    g.globalAlpha = 1
    g.stroke(daToccare)
  }

  if (c.fiumi.length > 0) {
    const acceso = (l: FormaCartina) => c.strato === 'fiumi' && c.evidenzia && (!c.toccabili || c.toccabili.has(l.id))
    g.lineCap = 'round'
    g.strokeStyle = colori.fiumeSpento
    g.lineWidth = c.strato === 'fiumi' ? 1.4 : 1
    g.stroke(insieme(c.fiumi.filter((l) => !acceso(l)), f))
    g.strokeStyle = colori.fiume
    g.lineWidth = 1.8
    g.stroke(insieme(c.fiumi.filter(acceso), f))
  }

  if (c.pallini.length > 0) disegnaPallini(g, c, f, colori)
  g.restore()
}

function disegnaPallini(g: Penna, c: Carta, f: Foglio, colori: Colori): void {
  const laghi = c.strato === 'laghi'
  const evidenti = c.evidenzia && (c.strato === 'capitali' || c.strato === 'citta')
  const dentro = c.pallini.filter((q) => !q.fuori)
  g.fillStyle = colori.pallino
  g.globalAlpha = 0.35
  g.fill(tondi(c.pallini.filter((q) => q.fuori), laghi ? 2 : 1.5, f))
  g.globalAlpha = 1
  g.fillStyle = colori.bordo
  g.fill(tondi(dentro, laghi ? 3 : evidenti ? 4.25 : 3.5, f))
  g.fillStyle = laghi ? colori.fiume : evidenti ? colori.scelta : colori.pallino
  g.fill(tondi(dentro, laghi ? 2 : evidenti ? 2.75 : 2.25, f))
}
