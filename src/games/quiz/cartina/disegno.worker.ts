/**
 * La carta nitida, disegnata fuori dalla pagina: a cartina ferma ha tutti i
 * pixel dello schermo, e su un telefono lento sono decine di millisecondi in cui
 * il dito che riparte aspetterebbe. Torna un'immagine, che la pagina posa.
 */

import { disegnaCarta, pixelDi, type Carta, type Colori } from './disegno'
import type { Foglio } from './forme'

export interface DaDisegnare {
  n: number
  /** Solo quel che e' cambiato dall'ultima volta: le forme del mondo viaggiano una volta sola. */
  cambi: Partial<Carta>
  foglio: Foglio
  colori: Colori
}

export interface Disegnata {
  n: number
  /** Null se qui non si puo' disegnare: ci pensa la pagina. */
  immagine: ImageBitmap | null
}

const carta = {} as Carta
let tela: OffscreenCanvas | null = null

self.onmessage = ({ data }: MessageEvent<DaDisegnare>) => {
  Object.assign(carta, data.cambi)
  let immagine: ImageBitmap | null = null
  try {
    const [w, h] = pixelDi(data.foglio)
    tela ??= new OffscreenCanvas(w, h)
    if (tela.width !== w || tela.height !== h) {
      tela.width = w
      tela.height = h
    }
    const g = tela.getContext('2d')
    if (g) {
      disegnaCarta(g, carta, data.foglio, data.colori)
      immagine = tela.transferToImageBitmap()
    }
  } catch {
    immagine = null
  }
  const risposta: Disegnata = { n: data.n, immagine }
  self.postMessage(risposta, { transfer: immagine ? [immagine] : [] })
}
