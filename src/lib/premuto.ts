/**
 * I tasti: si vedono premuti quando il dito li tocca, e nessun tocco si perde.
 *
 * **Come si vede.** I fogli di stile scrivono la pressione come
 * `[data-premuto]`, e l'attributo lo mette questo modulo. `:active` non basta:
 * Safari non lo accende senza un ascoltatore di `touchstart`, Chrome in una
 * pagina che scorre lo accende tardi, e un tocco veloce durava meno di un
 * fotogramma, quindi il tasto scattava senza muoversi. Qui un tasto premuto
 * resta giu' almeno `GIU_MINIMO_MS`. Dove si puo' scorrere aspetta un attimo
 * prima di scendere (`ATTESA_SCORRIMENTO_MS`), come fanno i telefoni: senza,
 * ogni tasto sfiorato scorrendo lampeggiava. Un dito che esce dal tasto lo
 * lascia andare, e se ci torna lo ripreme.
 *
 * **Come si sente.** Il clic lo decide il browser, e in tre casi non arriva
 * anche se il dito ha premuto e lasciato lo stesso tasto: due dita accavallate —
 * chi scrive svelto con i pollici li perdeva tutti e due —, il dito che scivola
 * di qualche punto, e il bordo di un tasto che premuto scende da sotto il dito.
 * Se il dito si alza sul tasto che aveva toccato, misurato dov'era quando l'ha
 * toccato, e il clic non arriva entro `ATTESA_CLIC_MS`, lo si fa qui; se quello
 * del browser arriva dopo, non conta due volte. Restano fuori i gesti: chi ha
 * `touch-action: none` segue il dito da se' (la griglia del Paroliere, il
 * leggio), tranne le tastiere, che lo hanno perché un dito che scivola non sia
 * uno scorrimento (`data-tasti`); e un tocco che ferma lo scorrimento non preme
 * niente.
 */

/** Quel che si preme: i bottoni, i link, e quel che fa da bottone. */
const PREMIBILE = 'button, a[href], [role="button"], [role="tab"], [role="radio"], [role="checkbox"], label, summary'

/** Un tasto toccato si vede giu' almeno per questo tempo. */
export const GIU_MINIMO_MS = 100
/** Dove si scorre, quanto si aspetta per capire se il dito preme o scorre. */
export const ATTESA_SCORRIMENTO_MS = 60
/** Quanto si aspetta il clic del browser, alzato il dito. */
export const ATTESA_CLIC_MS = 60
/** Entro questo tempo, il clic del browser che arriva dopo il nostro e' lo stesso tocco. */
const DOPPIONE_MS = 500
/** Un tocco cosi' vicino all'ultimo scorrimento serve a fermarlo. */
const FERMATA_MS = 100
/** Di quanto il dito puo' uscire dal tasto senza lasciarlo. */
const MARGINE_DITO = 10

interface Pressione {
  tasto: HTMLElement
  /** Dov'era il tasto quando lo si e' toccato: premuto scende, e il suo bordo non e' piu' li'. */
  dove: DOMRect
  margine: number
  /** Il clic lo si aspetta: non e' un gesto, ne' un tocco che ferma lo scorrimento. */
  clic: boolean
}

const pressioni = new Map<number, Pressione>()
const attese = new Map<Element, number>()
const spegnimenti = new Map<Element, number>()
const accesoAlle = new Map<Element, number>()
/** I tasti appena alzati, che aspettano il clic del browser: il timer, e dove si e' alzato il dito. */
const inArrivo = new Map<HTMLElement, { timer: number; x: number; y: number }>()
/** I clic fatti qui, con l'ora. */
const nostri = new WeakMap<Element, number>()
let scorsoAlle = -Infinity

function accendi(tasto: Element) {
  attese.delete(tasto)
  window.clearTimeout(spegnimenti.get(tasto))
  spegnimenti.delete(tasto)
  accesoAlle.set(tasto, performance.now())
  tasto.setAttribute('data-premuto', '')
}

function spegni(tasto: Element) {
  window.clearTimeout(attese.get(tasto))
  attese.delete(tasto)
  window.clearTimeout(spegnimenti.get(tasto))
  spegnimenti.delete(tasto)
  accesoAlle.delete(tasto)
  tasto.removeAttribute('data-premuto')
}

/** Il dito si e' alzato sul tasto: resta giu' quel che manca per vedersi. */
function lasciaVedere(tasto: Element) {
  if (attese.has(tasto)) {
    window.clearTimeout(attese.get(tasto))
    accendi(tasto)
  }
  const resta = GIU_MINIMO_MS - (performance.now() - (accesoAlle.get(tasto) ?? -Infinity))
  if (resta <= 0) spegni(tasto)
  else spegnimenti.set(tasto, window.setTimeout(() => spegni(tasto), resta))
}

function spento(tasto: Element): boolean {
  return tasto.matches(':disabled, [aria-disabled="true"]')
}

function tastoDi(bersaglio: EventTarget | null): HTMLElement | null {
  const tasto = bersaglio instanceof Element ? bersaglio.closest<HTMLElement>(PREMIBILE) : null
  return tasto && !spento(tasto) ? tasto : null
}

/** Se il dito qui puo' scorrere, e se il gesto lo segue qualcun altro. */
function gestiSotto(tasto: Element): { scorre: boolean; gesto: boolean } {
  const radice = document.scrollingElement
  let scorre = radice !== null && radice.scrollHeight > radice.clientHeight + 1
  for (let e: Element | null = tasto; e && e !== document.body; e = e.parentElement) {
    const stile = getComputedStyle(e)
    if (stile.touchAction === 'none' && !e.hasAttribute('data-tasti')) return { scorre: false, gesto: true }
    if (!scorre && /auto|scroll/.test(stile.overflowY) && e.scrollHeight > e.clientHeight + 1) scorre = true
  }
  return { scorre, gesto: false }
}

function dentro({ dove, margine }: Pressione, x: number, y: number): boolean {
  return x >= dove.left - margine && x <= dove.right + margine && y >= dove.top - margine && y <= dove.bottom + margine
}

function giu(e: PointerEvent) {
  // Il tasto destro del mouse non preme niente.
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const tasto = tastoDi(e.target)
  if (!tasto) return
  const dito = e.pointerType === 'touch'
  if (dito && performance.now() - scorsoAlle < FERMATA_MS) return
  const { scorre, gesto } = gestiSotto(tasto)
  pressioni.set(e.pointerId, {
    tasto,
    dove: tasto.getBoundingClientRect(),
    margine: dito ? MARGINE_DITO : 0,
    clic: !gesto,
  })
  if (dito && scorre) {
    window.clearTimeout(attese.get(tasto))
    attese.set(tasto, window.setTimeout(() => accendi(tasto), ATTESA_SCORRIMENTO_MS))
  } else accendi(tasto)
}

function muove(e: PointerEvent) {
  const p = pressioni.get(e.pointerId)
  if (!p || attese.has(p.tasto)) return
  const sopra = dentro(p, e.clientX, e.clientY)
  if (sopra !== p.tasto.hasAttribute('data-premuto')) (sopra ? accendi : spegni)(p.tasto)
}

function su(e: PointerEvent) {
  const p = pressioni.get(e.pointerId)
  if (!p) return
  pressioni.delete(e.pointerId)
  if (!dentro(p, e.clientX, e.clientY)) {
    spegni(p.tasto)
    return
  }
  lasciaVedere(p.tasto)
  if (!p.clic) return
  // Chi aspettava da prima va prima: scrivendo svelti l'ordine delle lettere conta.
  for (const tasto of [...inArrivo.keys()]) clicca(tasto)
  inArrivo.set(p.tasto, {
    timer: window.setTimeout(() => clicca(p.tasto), ATTESA_CLIC_MS),
    x: e.clientX,
    y: e.clientY,
  })
}

/** Il clic che il browser non ha mandato. Non `click()`: quello ha `detail` zero, e i giochi lo prendono per la tastiera. */
function clicca(tasto: HTMLElement) {
  const { timer, x = 0, y = 0 } = inArrivo.get(tasto) ?? {}
  window.clearTimeout(timer)
  inArrivo.delete(tasto)
  if (!tasto.isConnected || spento(tasto)) return
  nostri.set(tasto, performance.now())
  tasto.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1, clientX: x, clientY: y }),
  )
}

function annulla(e: PointerEvent) {
  const p = pressioni.get(e.pointerId)
  pressioni.delete(e.pointerId)
  if (p) spegni(p.tasto)
}

/** Il clic del browser: quello atteso, un doppione del nostro, o uno finito accanto al tasto. */
function clic(e: MouseEvent) {
  // `detail` e' zero per la tastiera e per chi legge lo schermo: quelli non vengono da un dito.
  if (!e.isTrusted || e.detail === 0 || !(e.target instanceof Element)) return
  for (const [tasto, { timer }] of inArrivo) {
    const suo = tasto.contains(e.target)
    // Il tasto e' sceso, e il clic e' andato a quel che gli sta attorno.
    if (!suo && !e.target.contains(tasto)) continue
    if (suo) {
      window.clearTimeout(timer)
      inArrivo.delete(tasto)
    } else {
      ferma(e)
      clicca(tasto)
    }
    return
  }
  const tasto = tastoDi(e.target)
  if (tasto && performance.now() - (nostri.get(tasto) ?? -Infinity) < DOPPIONE_MS) {
    nostri.delete(tasto)
    ferma(e)
  }
}

function ferma(e: Event) {
  e.preventDefault()
  e.stopImmediatePropagation()
}

function lasciaTutto() {
  for (const { tasto } of pressioni.values()) spegni(tasto)
  pressioni.clear()
}

/** Anche la tastiera preme: lo spazio finché e' giu', l'invio per un attimo. */
function tastiera(e: KeyboardEvent) {
  if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat || !(e.target instanceof Element)) return
  if (!e.target.matches(PREMIBILE) || spento(e.target)) return
  accendi(e.target)
  lasciaVedere(e.target)
}

let installato = false

export function installaPremuto(): void {
  if (installato || typeof document === 'undefined') return
  installato = true
  const opzioni = { capture: true, passive: true } as const
  document.addEventListener('pointerdown', giu, opzioni)
  document.addEventListener('pointermove', muove, opzioni)
  document.addEventListener('pointerup', su, opzioni)
  document.addEventListener('pointercancel', annulla, opzioni)
  document.addEventListener('scroll', () => (scorsoAlle = performance.now()), opzioni)
  document.addEventListener('click', clic, true)
  document.addEventListener('keydown', tastiera, opzioni)
  document.addEventListener('dragstart', lasciaTutto, opzioni)
  window.addEventListener('blur', lasciaTutto)
  document.addEventListener('visibilitychange', lasciaTutto)
}
