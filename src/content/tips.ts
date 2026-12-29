// Loading-screen tips (§6.9). Own wording, paraphrased from docs/BOOK_NOTES.md themes. Pending clinician review.
const lobectomy: readonly string[] = [
  'From the front, the middle lobe is met vein first, then bronchus, then arteries.',
  'The middle lobe vein joins the superior pulmonary vein. Keep the upper lobe’s drainage intact.',
  'The middle lobe bronchus sits just behind its vein, and its arteries run right above the bronchus.',
  'Before the bronchus is stapled, the lung is briefly inflated to prove the right airway is clamped.',
  'Leaving the fissure until last avoids digging for the artery in a fused fissure.',
  'The phrenic nerve runs over the front of the hilum. Displace it early and keep diathermy clear of it.',
  'Nodes between the middle and lower lobe bronchi often hide small bleeding bronchial arteries.',
  'Pass a right-angled clamp fully around a structure before you bring in the stapler.',
  'The specimen comes out in a bag so tumour cells are not left in the wound.',
  'A warm-water test at the end shows air bubbling from the stump or raw lung surface.',
];

const bullectomy: readonly string[] = [
  'Only lung tissue is divided in this operation. No large vessel is cut.',
  'Bullae usually sit at the very top of the upper lobe.',
  'Grasp the lung just below the bullae. Their walls are thin and tear easily.',
  'The staple line belongs on healthy lung, below the last bulla.',
  'Look round both jaws before you fire: only lung should lie between them.',
  'Lift only as far as you need. Too much pull can tear the lung.',
  'Hold the firing button until the slider has run the whole way.',
];

export const tips: readonly string[] =
  document.documentElement.dataset.op === 'bullectomy' ? bullectomy : lobectomy;
