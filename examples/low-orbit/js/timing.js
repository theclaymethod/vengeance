export const COUNTDOWN=4.4
export const SWITCHES=[4.4,2.94,1.48]
export const SLOW=.72
export const STILL=2.45
export const FILM_RATE=1.4
export const frame=FILM_RATE/60
// Arrival time comes from crossing the beam, including the part of the
// final 240 Hz tick spent past the line. All presenters use this instant.
export const atLine=r=>r.finished-(1-r.lineFraction)/240
export const coastAge=race=>Math.max(1e-9,race.time+race.remainder-atLine(race.cars[0]))
export function coast(t){
  if(t<=SLOW)return t
  const length=STILL-SLOW,x=Math.min(1,(t-SLOW)/length)
  // Integral of 1 - smoothstep. The terminal pose doesn't depend on how
  // often the display refreshes or how long the last frame took.
  return SLOW+length*x*(1-x*x*(1-.5*x))
}
