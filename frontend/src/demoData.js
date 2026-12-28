// frontend/src/demoData.js
export const DEMO_SAMPLE_KEY = 'lost-city-of-time';

export const DEMO_STORY_RESPONSE = {
  title: 'The Lost City of Time',
  language: 'en-IN',
  mode: 'story_and_quiz',
  story: `Beneath the shifting ochre dunes of the Thar, old brass astrolabes still hummed at dusk...
(Replace this with a real output copied from your live POST /process response.)`,
  quiz: [
    {
      question: 'What did the travelers discover beneath the dunes?',
      options: [
        'A buried library of star charts',
        'A forgotten sea port',
        'An underground salt mine',
        'A modern weather station',
      ],
      answer_index: 0,
      explanation: 'The passage opens with brass astrolabes and star-mapped chambers hidden beneath the sand.',
    },
  ],
  // Optional: drop a pre-generated .wav/.mp3 into frontend/public/demo/
  audio_url: '/demo/lost-city-of-time.mp3',
};
