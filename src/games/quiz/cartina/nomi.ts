/**
 * Dove vanno i nomi sulla cartina: a risposta data quelli dei posti della
 * domanda, le pillole, e poi quelli dei paesi che ci stanno, dal piu' grande.
 * Si rifanno solo quando si ridisegna la cartina, perché dipendono dalla scala
 * e non da dove la si e' spostata.
 */

import type { PuntoXY } from './geometria'

/** Una pillola: il nome di un posto della domanda. Ci deve essere per forza. */
export interface NomeForte {
  id: string
  xy: PuntoXY
  testo: string
  classe: string
  bandiera?: string
  /** Sopra il punto, per i pallini e i fiumi: il nome non copre quel che dice. */
  sopra: boolean
}

/** Il nome di un paese di contorno: c'e' solo se ci sta. */
export interface NomePaese {
  id: string
  xy: PuntoXY
  testo: string
  /** Quanto e' largo il paese, in unita' della cartina. */
  largo: number
}

export interface NomiDisposti {
  /** Lo spostamento di ogni pillola dal suo posto, in pixel, nello stesso ordine. */
  forti: PuntoXY[]
  paesi: NomePaese[]
}

/** Quanto e' alto un nome, in pixel. */
const ALTEZZA = 21
/** Sotto questa larghezza sullo schermo un paese di contorno resta senza nome. */
const PAESE_MINIMO = 38

/** Dove provare un nome della risposta che cadrebbe su un altro: in mezze larghezze e in righe. */
const SPOSTAMENTI: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [0, 2],
  [0, -2],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [0, 3],
  [0, -3],
]

export function disponi(forti: readonly NomeForte[], paesi: readonly NomePaese[], k: number): NomiDisposti {
  const occupati: Array<[number, number, number, number]> = []
  const coperto = (x: number, y: number, w: number, h: number) => {
    let area = 0
    for (const [a, b, c, d] of occupati) {
      const larghezza = Math.min(x + w, c) - Math.max(x, a)
      const altezza = Math.min(y + h, d) - Math.max(y, b)
      if (larghezza > 0 && altezza > 0) area += larghezza * altezza
    }
    return area
  }
  const presi = new Set(forti.map((n) => n.id))

  // I nomi della risposta ci devono essere tutti: uno che cadrebbe su un altro prova le righe sopra e
  // sotto, poi di lato, e se non c'e' posto da nessuna parte prende quello dove copre meno.
  const spostati = forti.map((n): PuntoXY => {
    const w = n.testo.length * 6.6 + (n.bandiera ? 30 : 14)
    const x = n.xy[0] * k - w / 2
    const y = n.xy[1] * k - ALTEZZA * (n.sopra ? 1.35 : 0.5)
    let meno = Infinity
    let scelto: PuntoXY = [0, 0]
    for (const [mezze, righe] of SPOSTAMENTI) {
      const dx = mezze * (w / 2 + 4)
      const dy = righe * (ALTEZZA + 3)
      const area = coperto(x + dx, y + dy, w, ALTEZZA)
      if (area < meno) [meno, scelto] = [area, [dx, dy]]
      if (area === 0) break
    }
    occupati.push([x + scelto[0], y + scelto[1], x + scelto[0] + w, y + scelto[1] + ALTEZZA])
    return scelto
  })

  // I paesi dal piu' grande sullo schermo: i piccoli, se non c'e' posto, restano senza nome.
  const stanno = paesi.filter((n) => {
    if (n.largo * k <= PAESE_MINIMO || presi.has(n.id)) return false
    const w = n.testo.length * 6.6 + 14
    const x = n.xy[0] * k - w / 2
    const y = n.xy[1] * k - ALTEZZA / 2
    if (coperto(x, y, w, ALTEZZA) > 0) return false
    occupati.push([x, y, x + w, y + ALTEZZA])
    return true
  })
  return { forti: spostati, paesi: stanno }
}
