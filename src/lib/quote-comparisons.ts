import type { CityCostBenchmark } from "./types";

// Editorial examples for comparing two written bids. Prices and local ranges
// stay in the existing catalog and never come from these examples.
interface QuoteComparison {
  title: string;
  description: string;
  question: string;
  example: string;
  request: string;
}

const comparisons: Record<string, QuoteComparison> = {
  "heat-pump-install/colorado/denver": {
    title: "Denver Heat Pump Installation Cost & Quote Checklist",
    description: "See an illustrative heat pump installation range for Denver, CO. Compare written quotes for heating capacity, electrical work and panel upgrades.",
    question: "Do both heat pump quotes cover the same electrical work?",
    example: "One Denver estimate might say “electrical work included” while the other lists a separate panel upgrade. The sample range above excludes panel upgrades.",
    request: "Could you separate the equipment, installation and any panel upgrade, and show which items are included in the total?",
  },
  "furnace-replacement/idaho/boise": {
    title: "Boise Furnace Replacement Cost & Quote Checklist",
    description: "Use a sample gas furnace replacement range for Boise, ID, to compare estimates. Check whether permits, vent work and testing are included in each total.",
    question: "Which fees belong in the furnace replacement total?",
    example: "A Boise quote that says “permit by owner” leaves a cost to clarify. A second quote might include that fee in the installed price. Give each fee its own line before comparing the totals.",
    request: "Who pays any permit and inspection fees? Can you list what the quoted price covers for vent work and testing?",
  },
  "furnace-replacement/colorado/colorado-springs": {
    title: "Furnace Replacement Cost in Colorado Springs, CO",
    description: "Compare gas furnace estimates in Colorado Springs, CO. See an illustrative installed range and questions about model output, inspections and written warranties.",
    question: "Are both installers quoting the same furnace?",
    example: "One proposal may name a furnace series while another lists an exact model and output. The series name alone leaves the equipment comparison incomplete.",
    request: "Could you include the full model number, the output you used for my address and any inspection fees in the written estimate?",
  },
  "ac-replacement/nevada/las-vegas": {
    title: "Las Vegas AC Replacement Cost & Quote Checklist",
    description: "Compare central AC replacement estimates in Las Vegas, NV. See an illustrative installed range and check access, labor and urgent scheduling charges.",
    question: "Is a rush fee part of the AC replacement price?",
    example: "A same-day replacement proposal and a standard appointment may show different labor totals for the same equipment. Look for scheduling and access fees before comparing the equipment prices.",
    request: "Could you show the standard installation price separately from any rush fee, roof access or attic labor?",
  },
  "heat-pump-install/utah/salt-lake-city": {
    title: "Heat Pump Installation Cost in Salt Lake City, UT",
    description: "Review an illustrative heat pump installation range for Salt Lake City. Compare written quotes for backup heat, controls and equipment included.",
    question: "Do the estimates describe the same backup heat plan?",
    example: "One proposal may keep an existing furnace while the other includes new backup equipment. Mark which equipment is staying, which items are new and who supplies the controls.",
    request: "Can you list any backup equipment and controls, and show what each adds to the installation total?",
  },
  "heat-pump-install/idaho/boise": {
    title: "Boise Heat Pump Installation Cost & Quote Checklist",
    description: "See a sample heat pump installation range for Boise, ID. Check whether the quote includes the existing furnace, controls and testing.",
    question: "What happens to my existing furnace?",
    example: "A proposal that keeps the existing gas furnace may include work on the controls. A proposal that removes it may list disposal instead. Compare those tasks separately.",
    request: "Will my existing furnace stay? Which control, testing or removal costs have you included in the quoted total?",
  },
  "heat-pump-install/arizona/tucson": {
    title: "Tucson Heat Pump Installation Cost & Quote Checklist",
    description: "Compare Tucson heat pump installation quotes using an illustrative range. Check duct work and removal costs when replacing an evaporative cooler.",
    question: "Does the quote include the change from an evaporative cooler?",
    example: "If you are replacing a cooler, one bid may include its removal while another lists only the new heat pump. The sample range above also excludes major ductwork.",
    request: "Could you list cooler removal and any duct changes separately and mark which items are in the total?",
  },
  "heat-pump-install/florida/tampa": {
    title: "Tampa Heat Pump Installation Cost & Quote Checklist",
    description: "See a sample heat pump installation range for Tampa, FL. Compare estimates for heating, cooling, outdoor mounting and labor.",
    question: "Does each estimate include heating and cooling?",
    example: "A heat pump quote and a cooling-only proposal may cover different equipment. If a separate heating option appears as an add-on, put it beside the main total on your worksheet.",
    request: "Can you show the full installed price for heating and cooling, including any outdoor pad and anchoring work?",
  },
  "furnace-replacement/colorado/aurora": {
    title: "Furnace Replacement Cost in Aurora, CO",
    description: "Compare gas furnace replacement quotes in Aurora, CO. See a sample installed range and ask about access, removal and labor charges.",
    question: "Are access and removal included in the labor charge?",
    example: "One bid may include moving the old furnace out of the basement or attic. Another may list removal without saying whether access labor is included.",
    request: "Does the total include moving both units through my home and disposing of the old furnace? Which charges could change?",
  },
  "ac-replacement/texas/austin": {
    title: "Austin AC Replacement Cost & Quote Checklist",
    description: "Compare central AC replacement quotes in Austin, TX. See an illustrative range and check what each bid includes for airflow measurements and duct work.",
    question: "Does a duct testing line include any repairs?",
    example: "A quote may include measurements but leave repairs as a separate decision. The sample range above excludes major ductwork. Keep testing and repair costs on different lines.",
    request: "Which measurements will I receive, and what work would require a separate estimate and approval?",
  },
};

export function quoteComparison(row: Pick<CityCostBenchmark, "service_type" | "state_slug" | "city_slug">): QuoteComparison | undefined {
  return comparisons[[row.service_type, row.state_slug, row.city_slug].join("/")];
}
