import type { MetabolicCycleSpec, MetabolicCycleStep } from "./graphTypes";
type Lesson = MetabolicCycleSpec & {
  title: string;
  summary: string;
  tags: string[];
  question: string;
  answer: string;
};
function step(
  metabolite: string,
  enzyme?: string,
  reason?: string,
  entry?: string,
  exit?: string,
  defect?: string,
): MetabolicCycleStep {
  return { metabolite, enzyme, reason, entry, exit, defect };
}
function lesson(
  title: string,
  tags: string[],
  summary: string,
  steps: MetabolicCycleStep[],
  question: string,
  answer: string,
  cycle = false,
): Lesson {
  return {
    kind: "metabolic_cycle",
    topology: cycle ? "cycle" : "linear",
    title,
    tags,
    summary,
    steps,
    question,
    answer,
  };
}
export const mechanisms = [
  lesson(
    "Tyrosine degradation",
    ["alkaptonuria", "tyrosinemia", "tyrosine catabolism", "FAH"],
    "The carbon skeleton splits into two products. One can support glucose production and the other is ketogenic.",
    [
      step(
        "Tyrosine",
        "Tyrosine aminotransferase",
        "The amino group moves to α-ketoglutarate. The remaining carbon skeleton continues below.",
        "Vitamin B₆ as PLP",
      ),
      step(
        "4-Hydroxyphenylpyruvate",
        "4-Hydroxyphenylpyruvate dioxygenase",
        "Oxidation and loss of CO₂ produce homogentisate.",
      ),
      step(
        "Homogentisate",
        "Homogentisate 1,2-dioxygenase",
        "This enzyme opens the aromatic ring. Without it, homogentisate accumulates and urine darkens on standing.",
        undefined,
        undefined,
        "Alkaptonuria",
      ),
      step(
        "Maleylacetoacetate",
        "Maleylacetoacetate isomerase",
        "Rearrangement prepares the molecule for cleavage.",
      ),
      step(
        "Fumarylacetoacetate",
        "Fumarylacetoacetate hydrolase",
        "Failure of this last cleavage leads to toxic metabolites including succinylacetone.",
        undefined,
        undefined,
        "Tyrosinemia type I",
      ),
      step(
        "Fumarate + acetoacetate",
        undefined,
        "Fumarate enters the TCA cycle. Acetoacetate is a ketone body.",
      ),
    ],
    "Why is tyrosine both glucogenic and ketogenic?",
    "Its last cleavage yields fumarate, which can feed gluconeogenesis via oxaloacetate, and acetoacetate, a ketone body.",
  ),
  lesson(
    "Citric acid cycle",
    ["TCA", "Krebs", "acetyl CoA", "mitochondria"],
    "Each turn oxidises one acetyl group and regenerates oxaloacetate. Reduced carriers deliver electrons to the respiratory chain.",
    [
      step(
        "Oxaloacetate",
        "Citrate synthase",
        "Four carbons combine with a two-carbon acetyl group.",
        "Acetyl-CoA",
      ),
      step(
        "Citrate",
        "Aconitase",
        "Rearrangement makes the next oxidation possible.",
      ),
      step(
        "Isocitrate",
        "Isocitrate dehydrogenase",
        "The first oxidative decarboxylation leaves five carbons.",
        "NAD⁺",
        "NADH + CO₂",
      ),
      step(
        "α-Ketoglutarate",
        "α-Ketoglutarate dehydrogenase",
        "A second carbon leaves. Energy is conserved in a thioester.",
        "CoA + NAD⁺",
        "NADH + CO₂",
      ),
      step(
        "Succinyl-CoA",
        "Succinyl-CoA synthetase",
        "The thioester drives substrate-level phosphorylation.",
        "GDP + Pᵢ",
        "GTP + CoA",
      ),
      step(
        "Succinate",
        "Succinate dehydrogenase",
        "Complex II passes electrons through bound FAD to ubiquinone.",
        "Q",
        "QH₂",
      ),
      step(
        "Fumarate",
        "Fumarase",
        "Hydration introduces the hydroxyl group oxidised next.",
        "H₂O",
      ),
      step(
        "Malate",
        "Malate dehydrogenase",
        "Oxaloacetate is available to accept another acetyl group.",
        "NAD⁺",
        "NADH",
      ),
    ],
    "Which step links the cycle directly to the inner mitochondrial membrane?",
    "Succinate dehydrogenase is complex II. Its electrons reach Q without passing through complex I.",
    true,
  ),
  lesson(
    "Glycolysis",
    ["PFK-1", "glucose", "pyruvate", "ATP"],
    "Two ATP are invested before the split. The payoff reactions then run twice per glucose, giving two net ATP.",
    [
      step(
        "Glucose",
        "Hexokinase or glucokinase",
        "Phosphorylation keeps glucose inside the cell.",
        "ATP",
      ),
      step(
        "Glucose 6-phosphate",
        "Phosphoglucose isomerase",
        "The sugar changes from an aldose to a ketose.",
      ),
      step(
        "Fructose 6-phosphate",
        "Phosphofructokinase-1",
        "This regulated step commits carbon to glycolysis.",
        "ATP",
      ),
      step(
        "Fructose 1,6-bisphosphate",
        "Aldolase",
        "The six-carbon sugar splits into two trioses.",
      ),
      step(
        "Glyceraldehyde 3-phosphate + DHAP",
        "Triose phosphate isomerase",
        "DHAP becomes a second glyceraldehyde 3-phosphate.",
      ),
      step(
        "2 × glyceraldehyde 3-phosphate",
        "Glyceraldehyde 3-phosphate dehydrogenase",
        undefined,
        "2 NAD⁺ + 2 Pᵢ",
        "2 NADH",
      ),
      step(
        "2 × 1,3-bisphosphoglycerate",
        "Phosphoglycerate kinase",
        "The ATP investment is recovered.",
        "2 ADP",
        "2 ATP",
      ),
      step("2 × 3-phosphoglycerate", "Phosphoglycerate mutase"),
      step("2 × 2-phosphoglycerate", "Enolase", undefined, undefined, "2 H₂O"),
      step(
        "2 × phosphoenolpyruvate",
        "Pyruvate kinase",
        "This second ATP-producing step provides the net gain.",
        "2 ADP",
        "2 ATP",
      ),
      step("2 × pyruvate"),
    ],
    "Why are four ATP formed but only two gained?",
    "Two ATP are consumed before cleavage. Each of the two trioses generates two ATP.",
  ),
  lesson(
    "Oxidative pentose phosphate pathway",
    ["G6PD", "PPP", "NADPH", "glutathione"],
    "The oxidative branch makes reducing power. Red cells use it to maintain reduced glutathione during oxidative stress.",
    [
      step(
        "Glucose 6-phosphate",
        "Glucose 6-phosphate dehydrogenase",
        "G6PD starts the oxidative branch.",
        "NADP⁺",
        "NADPH",
      ),
      step(
        "6-Phosphogluconolactone",
        "Lactonase",
        "Water opens the lactone ring.",
        "H₂O",
      ),
      step(
        "6-Phosphogluconate",
        "6-Phosphogluconate dehydrogenase",
        "Loss of one carbon produces a five-carbon sugar.",
        "NADP⁺",
        "NADPH + CO₂",
      ),
      step(
        "Ribulose 5-phosphate",
        undefined,
        "It can be converted to ribose 5-phosphate for nucleotides.",
      ),
    ],
    "Why can G6PD deficiency make oxidants particularly harmful to red cells?",
    "Less NADPH limits glutathione recycling, leaving haemoglobin and membranes more vulnerable to oxidation.",
  ),
  lesson(
    "Hepatic fructose metabolism",
    ["aldolase B", "fructokinase", "hereditary fructose intolerance"],
    "The liver phosphorylates fructose before splitting it into three-carbon units. A block after phosphorylation can trap phosphate.",
    [
      step(
        "Fructose",
        "Fructokinase",
        "Failure here prevents phosphate trapping.",
        "ATP",
      ),
      step(
        "Fructose 1-phosphate",
        "Aldolase B",
        "An aldolase B block traps phosphate and impairs hepatic glucose production.",
      ),
      step(
        "DHAP + glyceraldehyde",
        undefined,
        "DHAP can enter glycolysis. Triokinase phosphorylates glyceraldehyde to glyceraldehyde 3-phosphate.",
      ),
    ],
    "Why does the position of the enzyme defect matter?",
    "Fructokinase deficiency prevents fructose 1-phosphate formation. Aldolase B deficiency allows that compound to accumulate.",
  ),
  lesson(
    "Galactose metabolism",
    ["GALT", "galactokinase", "galactosemia", "galactitol"],
    "A sugar phosphate exchanges its UDP group with a nucleotide sugar, connecting galactose to glucose metabolism.",
    [
      step(
        "Galactose",
        "Galactokinase",
        "Excess free galactose can be reduced to galactitol, which can accumulate in the lens.",
        "ATP",
      ),
      step(
        "Galactose 1-phosphate",
        "Galactose 1-phosphate uridylyltransferase",
        "GALT transfers the uridylyl group to galactose 1-phosphate.",
        "UDP-glucose",
        "Glucose 1-phosphate",
      ),
      step(
        "UDP-galactose",
        "UDP-galactose 4-epimerase",
        "Epimerisation recycles the nucleotide sugar.",
      ),
      step("UDP-glucose"),
    ],
    "Which block permits galactose 1-phosphate to build up?",
    "GALT deficiency. Galactokinase still forms the phosphate, but the transfer step is impaired.",
  ),
  lesson(
    "Pyruvate to acetyl-CoA",
    ["PDH", "thiamine", "lipoate", "mitochondria"],
    "The pyruvate dehydrogenase complex couples carbon loss to acetyl transfer. The lipoamide arm carries intermediates between enzymes.",
    [
      step(
        "Pyruvate",
        "E1 · Pyruvate dehydrogenase",
        "Thiamine pyrophosphate stabilises the two-carbon fragment.",
        "TPP",
        "CO₂",
      ),
      step(
        "Hydroxyethyl-TPP",
        "E1 · Reductive acetylation",
        "The fragment is oxidised as it moves to lipoamide.",
        "Oxidised lipoamide",
      ),
      step(
        "Acetyllipoamide",
        "E2 · Dihydrolipoyl transacetylase",
        "Transfer to CoA frees the reduced lipoamide arm.",
        "CoA",
      ),
      step(
        "Acetyl-CoA",
        undefined,
        "E3 recycles reduced lipoamide via FAD, passing electrons to NAD⁺ to form NADH.",
      ),
    ],
    "Why does loss of E3 activity slow the earlier steps?",
    "The oxidised lipoamide arm must be regenerated before it can accept another two-carbon fragment.",
  ),
  lesson(
    "Lactate recycling between muscle and liver",
    ["Cori cycle", "lactate", "gluconeogenesis"],
    "Muscle regenerates NAD⁺ rapidly. The liver spends energy to return the carbon as glucose.",
    [
      step(
        "Glucose in muscle",
        "Glycolysis",
        "One glucose yields two pyruvate molecules.",
        undefined,
        "2 net ATP + 2 NADH",
      ),
      step(
        "2 × pyruvate in muscle",
        "Lactate dehydrogenase",
        "Regenerated NAD⁺ keeps glycolysis running.",
        "2 NADH",
        "2 NAD⁺",
      ),
      step(
        "2 × lactate in blood",
        "Hepatic lactate dehydrogenase",
        "The liver takes up lactate and reverses the redox reaction.",
        "2 NAD⁺",
        "2 NADH",
      ),
      step(
        "2 × pyruvate in liver",
        "Gluconeogenesis",
        "The liver releases glucose into blood for reuse by muscle.",
        "4 ATP + 2 GTP + 2 NADH",
      ),
    ],
    "Where is the net energy cost paid?",
    "The liver uses six high-energy phosphate equivalents to remake the glucose that yielded two ATP in muscle.",
    true,
  ),
];
