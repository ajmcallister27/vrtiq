import { isHourInWindow } from './util.js';

/**
 * A sponsor placement is eligible only when it is active, the resort's
 * average wait is strictly greater than its trigger, and the resort's local
 * hour falls inside the placement window (inclusive bounds).
 */
export function isSponsorEligible(sponsor, averageWaitMinutes, localHour) {
  if (!sponsor) return false;
  if (!sponsor.is_active && sponsor.is_active !== 1) return false;
  const trigger = Number(sponsor.trigger_min_wait_minutes);
  const wait = Number(averageWaitMinutes);
  if (!Number.isFinite(wait) || !Number.isFinite(trigger)) return false;
  if (wait <= trigger) return false;
  return isHourInWindow(localHour, sponsor.active_start_hour, sponsor.active_end_hour);
}

export function selectEligibleSponsors(sponsors, averageWaitMinutes, localHour) {
  return (sponsors || [])
    .filter((sponsor) => isSponsorEligible(sponsor, averageWaitMinutes, localHour))
    .sort((a, b) => Number(b.trigger_min_wait_minutes) - Number(a.trigger_min_wait_minutes) || String(a.id).localeCompare(String(b.id)));
}

export function publicSponsor(sponsor) {
  if (!sponsor) return null;
  return {
    id: sponsor.id,
    resort_id: sponsor.resort_id,
    business_name: sponsor.business_name,
    category: sponsor.category,
    headline: sponsor.headline,
    offer_details: sponsor.offer_details,
    cta_text: sponsor.cta_text,
    cta_url: sponsor.cta_url,
    trigger_min_wait_minutes: sponsor.trigger_min_wait_minutes,
    active_start_hour: sponsor.active_start_hour,
    active_end_hour: sponsor.active_end_hour,
  };
}
