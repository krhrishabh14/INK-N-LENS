// A hand-written example so guests can see the output shape without spending API credits.
export const SAMPLE_PAGE =
  "Lost City of Time: A rogue archaeologist discovers a forgotten map to a city that exists outside time. But to unlock its secrets and locate the treasure buried within, they must face a brutal international syndicate and an ancient curse.";

export const SAMPLE_RESULT = {
  sample: true,
  story: `The map arrived folded inside a ledger nobody had opened in ninety years. Tara Sen almost missed it. Then the ink moved.

It showed a city with no river, no road and no date. Where a compass rose should have been, someone had drawn a sundial without a shadow. Tara understood before she wanted to: this was a place that time had walked around.

She was not the only reader. By the time she reached the edge of the desert, the syndicate's trucks were already there, their headlamps cutting the dusk. Their leader wanted the treasure. He had not read the last line on the back of the map, the one that said what the city takes from anyone who carries something out.

Tara had read it. So when the gates opened, she left her watch on the threshold, walked in with empty hands, and went looking for the one thing worth knowing instead.`,
  quiz: [
    {
      question: "Where did Tara find the map?",
      options: ["Inside an old ledger", "Under a sundial", "In a syndicate truck", "On the city gates"],
      answer: "Inside an old ledger",
      explanation: "It was folded inside a ledger unopened for ninety years.",
    },
    {
      question: "What was drawn where a compass rose should have been?",
      options: ["A river", "A sundial without a shadow", "A headlamp", "A key"],
      answer: "A sundial without a shadow",
      explanation: "The shadowless sundial hinted that the city stood outside time.",
    },
    {
      question: "What did Tara leave at the threshold?",
      options: ["The map", "Her watch", "The ledger", "The treasure"],
      answer: "Her watch",
      explanation: "She set down her watch and entered with empty hands.",
    },
  ],
};
