/**
 * Guide videos that come after the demo in the home page's "Watch demo" popup. The files are part of the
 * site (apps/web/public/videos), so they play without YouTube. To add one: put the .mp4 and a poster .jpg
 * in public/videos and add a line here.
 */
export const GUIDE_VIDEOS = [
  { key: 'quotation-to-team', label: 'Quotation to Team guide', length: '4 min', blurb: 'quotation, booking, invoice, team', src: '/videos/quotation-to-team-guide.mp4', poster: '/videos/quotation-to-team-guide.jpg' },
] as const
