/**
 * Il disegno della carta, su un canvas qualunque: quello della pagina, o quello
 * del Web Worker che la fa nitida (`disegno.worker.ts`). Per questo qui non c'e'
 * niente della pagina: i colori arrivano gia' letti.
 */

import { aggiungi, giriSul, type Foglio, type FormaCartina } from './forme'

export type Penna = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface PallinoCartina {
  id: string
  x: number
  y: number
  /** Fuori da quel che si tocca: piu' piccolo e sbiadito. */
  fuori: boolean
}

/** Quel che c'e' sulla carta. */
export interface Carta {
  strato: string | null
  evidenzia: boolean
  paesi: readonly FormaCartina[]
  coste: FormaCartina | null
  confini: FormaCartina | null
  acque: readonly FormaCartina[]
  /** I bordi dei mari, senza il taglio del 180. */
  contorniAcque: readonly FormaCartina[]
  laghi: readonly FormaCartina[]
  fiumi: readonly FormaCartina[]
  pallini: readonly PallinoCartina[]
  /** I paesi della zona della partita: gli altri si attenuano. Null e' tutto il mondo. */
  zona: ReadonlySet<string> | null
  toccabili: ReadonlySet<string> | null
}

export const TOKEN = {
  mare: '--carta-mare',
  mareVivo: '--carta-mare-vivo',
  mareConfine: '--carta-mare-confine',
  riva: '--carta-riva',
  terra: '--carta-terra',
  terraQuieta: '--carta-terra-quieta',
  confine: '--carta-confine',
  costa: '--carta-costa',
  filo: '--carta-filo',
  fiume: '--carta-fiume',
  fiumeSpento: '--carta-fiume-spento',
  pallino: '--carta-pallino',
  scelta: '--carta-scelta',
  giusta: '--carta-giusta',
  sbagliata: '--carta-sbagliata',
  contorno: '--carta-contorno',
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
export function tondi(pallini: ReadonlyArray<Pick<PallinoCartina, 'x' | 'y'>>, raggio: number, f: Foglio): Path2D {
  const t = new Path2D()
  for (const q of pallini) {
    const y = q.y * f.k + f.y
    if (y < -10 - raggio || y > f.h + 10 + raggio) continue
    for (const giro of giriSul(f, q.x, q.x, 10 + raggio)) {
      const x = (q.x + giro) * f.k + f.x
      t.moveTo(x + raggio, y)
      t.arc(x, y, raggio, 0, Math.PI * 2)
    }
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

/** Il contorno di un adesivo: il filo d'inchiostro, e dentro il bordo bianco. Il colore ci va sopra. */
export function bordoAdesivo(g: Penna, t: Path2D, spesso: number, colori: Colori): void {
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.strokeStyle = colori.filo
  g.lineWidth = spesso + 3.5
  g.stroke(t)
  g.strokeStyle = colori.bordo
  g.lineWidth = spesso
  g.stroke(t)
}

/**
 * La carta: il mare, le terre, i laghi, i fiumi e i pallini. Non sa niente della partita.
 *
 * Due colori, e dicono che cosa si tocca: quel che si puo' scegliere e' chiaro, il resto e'
 * quieto e resta sotto. Di solito sono le terre; quando si cerca un mare, i mari.
 */
export function disegnaCarta(g: Penna, c: Carta, f: Foglio, colori: Colori): void {
  pulisci(g, f)
  g.fillStyle = colori.mare
  g.fillRect(0, 0, f.w, f.h)
  const siTocca = (x: FormaCartina) => !c.toccabili || c.toccabili.has(x.id)
  const mari = c.strato === 'acque'
  g.lineJoin = f.svelto ? 'bevel' : 'round'
  g.lineCap = f.svelto ? 'butt' : 'round'

  if (mari) {
    g.fillStyle = colori.mareVivo
    g.fill(insieme(c.acque.filter(siTocca), f))
    g.strokeStyle = colori.mareConfine
    g.lineWidth = 1.4
    g.stroke(insieme(c.contorniAcque.filter(siTocca), f))
  }

  const quieta = (paese: FormaCartina) => mari || (!!c.zona && !c.zona.has(paese.id))
  // Coste e confini si tracciano una volta sola: i contorni sono il pezzo del disegno che costa di piu'.
  const coste = insieme(c.coste ? [c.coste] : [], f)
  g.strokeStyle = colori.riva
  g.lineWidth = 5
  g.stroke(coste)
  g.fillStyle = colori.terraQuieta
  g.fill(insieme(c.paesi.filter(quieta), f))
  g.fillStyle = colori.terra
  g.fill(insieme(c.paesi.filter((paese) => !quieta(paese)), f))
  g.strokeStyle = colori.confine
  g.lineWidth = 1
  g.stroke(insieme(c.confini ? [c.confini] : [], f))
  g.strokeStyle = colori.costa
  g.lineWidth = 1.2
  g.stroke(coste)

  if (c.laghi.length > 0) {
    const vivi = (l: FormaCartina) => c.strato === 'laghi' && c.evidenzia && siTocca(l)
    const disegna = (laghi: FormaCartina[], dentro: string, orlo: string, spesso: number) => {
      const t = insieme(laghi, f)
      g.fillStyle = dentro
      g.strokeStyle = orlo
      g.lineWidth = spesso
      g.fill(t)
      g.stroke(t)
    }
    disegna(c.laghi.filter((l) => !vivi(l)), colori.mare, colori.confine, 0.8)
    disegna(c.laghi.filter(vivi), colori.fiume, colori.fiume, 1.6)
  }

  if (c.fiumi.length > 0) {
    const vivi = (l: FormaCartina) => c.strato === 'fiumi' && c.evidenzia && siTocca(l)
    g.strokeStyle = colori.fiumeSpento
    g.lineWidth = 1
    g.stroke(insieme(c.fiumi.filter((l) => !vivi(l)), f))
    g.strokeStyle = colori.fiume
    // Da lontano piu' sottili: spessi, cento fiumi insieme sono una macchia.
    g.lineWidth = Math.max(1.2, Math.min(2.2, f.k / 6))
    g.stroke(insieme(c.fiumi.filter(vivi), f))
  }

  if (c.pallini.length > 0) disegnaPallini(g, c, f, colori)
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
