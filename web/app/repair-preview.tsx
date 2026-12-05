'use client'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { copy } from './copy.ts'

const text = copy.landing.preview

// The first rows of test/october-november.csv, with the two that the file lacks back in place.
const ROWS = [
  ['2026-10-20 21:28:07', '0.00239944', false],
  ['2026-10-20 21:28:48', '0.00239944', true],
  ['2026-10-20 23:49:34', '0.00238225', false],
  ['2026-11-13 07:34:39', '0.00327153', false],
  ['2026-11-13 07:46:14', '0.00327153', true],
  ['2026-11-13 08:12:57', '0.0032233', false],
] as const
const CLOSING_BALANCE = '52.9279597'

// A missing row holds the check back for a moment, so the gap is seen before it is filled.
const START_MS = 500
const STEP_MS = 150
const GAP_MS = 700
const found = ROWS.filter(([, , isMissing]) => isMissing).length
const startOf = (row: number) =>
  START_MS +
  row * STEP_MS +
  ROWS.slice(0, row).filter(([, , isMissing]) => isMissing).length * GAP_MS
const at = (ms: number) => ({ '--at': `${ms}ms` }) as CSSProperties

/**
 * RepairPreview plays one repair: rows are checked, the missing ones are found, the last row closes the sum.
 * Its still state is the finished repair, which is also what shows when motion is turned off.
 */
export function RepairPreview() {
  const figure = useRef<HTMLElement>(null)
  const [isWaiting, setWaiting] = useState(false)
  // On a phone the card starts below the screen, and the repair would be over before it is seen.
  useEffect(() => {
    if (!figure.current) return
    const observer = new IntersectionObserver(([entry]) => setWaiting(!entry?.isIntersecting), {
      threshold: 0.5,
    })
    observer.observe(figure.current)
    return () => observer.disconnect()
  }, [])
  return (
    <figure
      ref={figure}
      className={`rounded-lg bg-bone p-6 text-canvas tabular-nums ${isWaiting ? 'ledger-waiting' : ''}`}
    >
      <figcaption className="label text-canvas!">{text.title}</figcaption>
      <ol className="mt-4">
        {ROWS.map(([time, amount, isMissing], row) => (
          <li key={time} className="relative border-stone border-t" style={at(startOf(row))}>
            {isMissing && (
              <span className="ledger-gap" aria-hidden="true">
                <span className="pulse" />
                {text.missing}
              </span>
            )}
            <p
              className={`ledger-row grid-cols-[1fr_auto] sm:grid-cols-[1fr_auto_72px] ${isMissing ? 'ledger-found' : ''}`}
            >
              <span>{time}</span>
              <span className="text-right max-sm:hidden">{copy.hbar(amount)}</span>
              <span className={`text-right ${isMissing ? '' : 'ledger-check'}`}>
                {isMissing ? text.recovered : text.matches}
              </span>
            </p>
          </li>
        ))}
      </ol>
      <p
        className="ledger-total"
        style={at(START_MS + ROWS.length * STEP_MS + found * GAP_MS + STEP_MS)}
      >
        <span>{text.closing}</span>
        <span>{copy.hbar(CLOSING_BALANCE)}</span>
      </p>
    </figure>
  )
}
