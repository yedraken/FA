import type { BiochemPathwaySpec } from "../../src/lib/media/biochemPathway";

/** Five organs feeding back into one another: the drawing that used to send its arrows round the outside of the page. */
export const LIPID_TRANSPORT: BiochemPathwaySpec = {
  title: "Lipid Transport: Exogenous, Endogenous, and Reverse Cholesterol Pathways",
  subtitle: "Plasma lipoproteins, LPL/HL lipolysis, receptor uptake, HDL maturation, and bile acid synthesis",
  layout: "layered",
  direction: "DOWN",
  compartments: [
    { id: "int", label: "Intestine (enterocyte)", kind: "other" },
    { id: "blood", label: "Blood (plasma)", kind: "blood" },
    { id: "cap", label: "Capillary endothelium", kind: "membrane" },
    { id: "liver", label: "Liver", kind: "liver" },
    { id: "per", label: "Peripheral tissue", kind: "other" },
  ],
  metabolites: [
    { id: "diet", name: "Dietary lipids", compartment: "int", role: "entry" },
    { id: "cm", name: "Chylomicron", compartment: "blood" },
    { id: "cmr", name: "Chylomicron remnant", compartment: "blood" },
    { id: "ffa", name: "Free fatty acids", compartment: "per", role: "branch" },
    { id: "hc", name: "Hepatic cholesterol", compartment: "liver" },
    { id: "vldl", name: "VLDL", compartment: "blood" },
    { id: "idl", name: "IDL", compartment: "blood" },
    { id: "ldl", name: "LDL", compartment: "blood" },
    { id: "pc", name: "Peripheral cholesterol", compartment: "per", role: "branch" },
    { id: "nhdl", name: "Nascent HDL (ApoA-I)", compartment: "blood" },
    { id: "mhdl", name: "Mature HDL", compartment: "blood" },
    { id: "ba", name: "Bile acids", compartment: "liver", role: "exit" },
  ],
  reactions: [
    { id: "r1", from: ["diet"], to: ["cm"], enzyme: "MTP (microsomal triglyceride transfer protein)", compartment: "int", rateLimiting: true, cofactorsIn: ["ApoB-48"], deficiencies: ["Abetalipoproteinemia (MTP deficiency: fat malabsorption, acanthocytes)"] },
    { id: "r2", from: ["cm"], to: ["cmr", "ffa"], enzyme: "Lipoprotein lipase (LPL)", compartment: "cap", cofactorsIn: ["ApoC-II"], inhibitors: ["ApoC-III"], deficiencies: ["Familial LPL deficiency (hypertriglyceridemia, pancreatitis)", "ApoC-II deficiency"] },
    { id: "r3", from: ["cmr"], to: ["hc"], enzyme: "ApoE/LRP1 and LDLR receptor-mediated uptake", compartment: "liver", cofactorsIn: ["ApoE"], deficiencies: ["Type III hyperlipoproteinemia (ApoE2/E2: remnant accumulation, palmar xanthomas)"] },
    { id: "r4", from: ["hc"], to: ["vldl"], enzyme: "MTP/ApoB-100 (VLDL assembly)", compartment: "liver", cofactorsIn: ["ApoB-100"] },
    { id: "r5", from: ["vldl"], to: ["idl", "ffa"], enzyme: "Lipoprotein lipase (LPL)", compartment: "cap", cofactorsIn: ["ApoC-II"], inhibitors: ["ApoC-III"] },
    { id: "r6", from: ["idl"], to: ["ldl"], enzyme: "Hepatic lipase (HL; acts on ApoE-containing IDL/HDL)", compartment: "blood" },
    { id: "r7", from: ["ldl"], to: ["pc"], enzyme: "LDL receptor (LDLR)", compartment: "per", deficiencies: ["Familial hypercholesterolemia (LDLR deficiency: tendon xanthomas, premature CAD)"], feedbackFrom: ["pc"], feedbackSign: "-" },
    { id: "r8", from: ["pc"], to: ["nhdl"], enzyme: "ABCA1", compartment: "per", cofactorsIn: ["ApoA-I"], deficiencies: ["Tangier disease (ABCA1 deficiency: low HDL, orange tonsils)"] },
    { id: "r9", from: ["nhdl"], to: ["mhdl"], enzyme: "LCAT (lecithin-cholesterol acyltransferase)", compartment: "blood", cofactorsIn: ["ApoA-I"], deficiencies: ["LCAT deficiency (corneal opacities, fish-eye disease)"] },
    { id: "r10", from: ["mhdl"], to: ["hc"], enzyme: "SR-BI (selective cholesteryl ester uptake)", compartment: "liver" },
    { id: "r11", from: ["hc"], to: ["ba"], enzyme: "Cholesterol 7α-hydroxylase (CYP7A1)", compartment: "liver", rateLimiting: true, cofactorsIn: ["NADPH", "O₂"], byproductsOut: ["NADP⁺", "H₂O"] },
  ],
  pearls: ["ApoC-II activates LPL and ApoC-III inhibits LPL; fibrates induce LPL expression pharmacologically rather than acting as direct LPL activators."],
};
