export type GuideStep = { target: string; title: string; text: string; tryNext?: boolean };
export type LessonGuideContent = { purpose: string; takeaway: string; steps: GuideStep[] };
// small helpers so we do not repeat the same guide steps on every page
const numbers = (text: string): GuideStep => ({
  target: '[data-guide="numbers"]',
  title: 'Choose your numbers',
  text,
});
const next = (text: string): GuideStep => ({
  target: '[data-guide="next"]',
  title: 'Move one calculation at a time',
  text,
  tryNext: true,
});
const tabs = (text: string): GuideStep => ({
  target: '[role="tablist"]',
  title: 'Explore the different views',
  text,
});
const read = (target: string, title: string, text: string): GuideStep => ({ target, title, text });
const course: GuideStep = {
  target: '.lesson-nav .next',
  title: 'Keep going when you are ready',
  text: 'This takes you to the next lesson. You can also choose any topic from the course map. There is no timer.',
};
const calculated = (
  purpose: string,
  takeaway: string,
  input: string,
  calculation: string,
  extra: GuideStep[] = [],
): LessonGuideContent => ({
  purpose,
  takeaway,
  steps: [
    numbers(input),
    ...extra,
    next(calculation),
    read(
      '.steps-bar',
      'Replay at your own pace',
      'Back revisits a step. Play slowly advances automatically; Pause stops it. Show all reveals the full example, and Start over rewinds it.',
    ),
    course,
  ],
});
export const LESSON_GUIDES: Record<string, LessonGuideContent> = {
  '/lecture/start': {
    purpose:
      'Meet Alice, Bob and Eve. Watch a message travel safely using two different keys: one to lock, one to unlock.',
    takeaway:
      'You will understand who shares a key, who keeps a secret, and what an attacker can see.',
    steps: [
      read(
        '.figwrap',
        'Follow the message',
        'Alice sends, Bob receives, and Eve watches. The yellow highlight follows the part of the story happening now.',
      ),
      next(
        'Next step moves the story forward. Try it here to watch Bob share his public key. The caption explains each scene.',
      ),
      read(
        '.steps-bar',
        'Watch or rewind',
        'Use Back to revisit a scene, or Play slowly to watch the whole journey. You can pause whenever you like.',
      ),
      course,
    ],
  },
  '/lecture/gcd': calculated(
    'Find the biggest number that divides two numbers exactly. This is the first tool we need for RSA keys.',
    'You will see why repeated division eventually finds the GCD.',
    'Start with the lecture numbers. Change the numbers opens the inputs; Calculate runs your example.',
    'Next step adds one division to the table. Read the remainder: it becomes the input for the next row.',
  ),
  '/lecture/inverse': calculated(
    'Find the number that undoes multiplication when we keep only a remainder. RSA uses this to build its private key.',
    'You will learn to read the extended Euclid table and recognise when an inverse does not exist.',
    'Change m and b to try another inverse. The lecture example is already ready to explore.',
    'Each click fills the next row. The highlighted cells and explanation show where each new value comes from.',
  ),
  '/lecture/power': calculated(
    'Compute a huge power using small steps: square, keep the remainder, and multiply only what you need.',
    'You will connect the hand calculation to the algorithm used to lock and unlock messages.',
    'Choose the base a, exponent b and modulus n. Calculate starts a fresh worked example.',
    'Each click reveals the next square or multiplication. Watch which powers are needed.',
    [
      tabs(
        'Square and multiply can be worked in two orders. Right to left builds the powers of a first; left to right is the exponentiation algorithm and its table.',
      ),
    ],
  ),
  '/lecture/rsa': {
    purpose:
      'Build a tiny pair of RSA keys, lock a message with the public key, then unlock it with the private key.',
    takeaway: 'You will follow the complete RSA journey and see the actual numbers at every stage.',
    steps: [
      numbers(
        'The example is ready. Change the numbers to choose p, q, e and your message M. Keep the numbers small while learning.',
      ),
      tabs(
        'Start at Make keys, then Encrypt, then Decrypt. You can return to any stage to inspect it again.',
      ),
      read(
        '.rsa-steps > li',
        'Read how the keys are built',
        'The numbered lines explain n, φ(n), e and d. Links open the smaller calculation behind a step.',
      ),
      read(
        '.nav-row .primary, .nav-row button',
        'Continue to encryption',
        'After inspecting the keys, use this button to move to encryption. In the encryption and decryption views, Next step reveals the power calculation piece by piece.',
      ),
      course,
    ],
  },
  '/lecture/why': calculated(
    'See why unlocking an RSA message returns the number you started with. Two number facts make the keys work together.',
    'You will connect Euler’s theorem to a real encryption and decryption example.',
    'Choose primes, e and a message to check the proof with your own small numbers.',
    'Next step reveals one part of the proof. Read the plain-language explanation alongside the equation.',
  ),
  '/lecture/signatures': calculated(
    'A signature lets someone check a message using your public key. Here you will sign a small number and check the result.',
    'You will see why changing the message makes verification fail.',
    'Choose the key numbers and the message to sign. Recalculate to start a new example.',
    'Each step shows signing or verification. Compare the recovered value with the message being checked.',
  ),
  '/lecture/primality': calculated(
    'RSA needs prime numbers. Miller–Rabin checks whether a candidate behaves like a prime using repeated powers and squares.',
    'You will learn what a witness means and why passing a round is not always a proof of primality.',
    'Choose a candidate n and a test base. Try the ready-made examples to compare a prime and a composite.',
    'Follow the decomposition, power and squaring checks one at a time. The explanation tells you when a round can stop.',
  ),
  '/lecture/crt': calculated(
    'Rebuild a number from its remainders. Then see how the same idea makes RSA decryption faster.',
    'You will connect the CRT calculation to doing two smaller RSA calculations instead of one large one.',
    'Choose whether to start with a number or with its remainders, then calculate.',
    'Each step builds a part of the answer. Look at the remainder checks to see why the result fits.',
  ),
  '/lecture/factoring': calculated(
    'Act as an attacker against a deliberately tiny RSA key. Find its two prime factors and use them to recover the private key.',
    'You will see why small RSA keys are easy to break and why real keys need much larger primes.',
    'Choose the public modulus and ciphertext, or keep the lecture example. These tiny values are for learning only.',
    'Walk through factoring n, rebuilding the private key and recovering the message.',
  ),
  '/lecture/small-e': calculated(
    'The same unpadded message is sent to several recipients with a small e. Combine the ciphertexts and recover the message.',
    'You will see why a low exponent and repeated textbook messages can be a dangerous combination.',
    'Choose a message, exponent and three moduli that share no factor other than 1. The lab calculates the ciphertexts for you. Start with the prepared example.',
    'Advance through the CRT combination, then the cube root. Check the recovered message against all three ciphertexts.',
  ),
  '/lecture/guessing': {
    purpose:
      'If a message can only be YES or NO, can an attacker guess it? Compare predictable textbook RSA with randomized OAEP.',
    takeaway:
      'You will see why encryption needs random padding, even when the key itself is large.',
    steps: [
      numbers(
        'Use the prepared tiny public key and ciphertext, or change the example. The attacker knows only the public information.',
      ),
      next(
        'The attacker encrypts each possible message and compares it with the intercepted ciphertext.',
      ),
      read(
        '.steps-bar',
        'Inspect both guesses',
        'Next step and Back let you compare the candidate ciphertexts. Matching one reveals the predictable message.',
      ),
      read(
        '#lesson .lesson-content > .collapse:last-of-type summary',
        'Compare real encryption',
        'Open this experiment after the tour to encrypt twice with textbook RSA and OAEP. Textbook results repeat; properly randomized OAEP results differ.',
      ),
      course,
    ],
  },
  '/lecture/keys': {
    purpose: 'Make your own key, share its public half, and save the keys of other people.',
    takeaway: 'You will know which part can be shared and how to check that a key is genuine.',
    steps: [
      tabs(
        'My keys holds the keys you own. Other people’s keys holds the contacts you can write to.',
      ),
      read(
        '[data-guide="my-keys"]',
        'Start with your own key',
        'Make one here. Then copy your public key and send it to someone. Never share the private key.',
      ),
      read(
        '[data-guide="storage"]',
        'Choose what stays on this device',
        'Private keys are forgotten when you close the tab unless you choose to keep them. Kept keys are stored unencrypted on this device.',
      ),
      course,
    ],
  },
  '/lecture/messages': {
    purpose: 'Encrypt or sign text or a file, and open and verify what others send you.',
    takeaway: 'You will send a message, receive one, and understand which key each action needs.',
    steps: [
      tabs(
        'Send encrypts a message, signs it, or both. Receive decrypts with the private key you choose, then verifies with the public key you choose.',
      ),
      read(
        '[aria-label="Send a message"] select',
        'Choose who it is for',
        'Their public key locks the message. Practise with Alice, or choose “Add a new person” without leaving this page.',
      ),
      read(
        '#msg-text, #msg-file',
        'Prepare the message',
        'After this tour, type a short message or pick a file, then encrypt it. “Try decrypting it” shows the other side.',
      ),
      course,
    ],
  },
  '/lecture/practice': {
    purpose:
      'Check your understanding with short questions using the same numbers and methods as the lessons.',
    takeaway:
      'You will know how to check an answer, ask for a hint and study a complete worked solution.',
    steps: [
      read(
        '#level',
        'Choose your practice set',
        'Start with the lecture examples. When you are ready, choose easy or challenging random numbers for a fresh quiz.',
      ),
      read(
        '.answer-row',
        'Try an answer first',
        'Work on paper, then type your answer and press Check. A wrong answer is a chance to try again; you can keep editing it.',
      ),
      read(
        '.question .collapse summary',
        'Get a small nudge',
        'Open Hint if you are stuck. Show the steps and the answer reveals the worked solution below it.',
      ),
      read(
        '.questions .question h3',
        'Work at your own pace',
        'Each question is independent. Your score at the top counts correct answers in this quiz. Follow a lesson’s Your turn link to jump straight to its matching topic.',
      ),
    ],
  },
};
