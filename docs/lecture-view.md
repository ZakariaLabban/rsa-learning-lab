# Lecture view

The lecture view is the default interface (`/`, and `/lecture/*`). It is meant for students
meeting RSA for the first time: one idea per page, every calculation shown as the same table the
lecture slides use, filled one row at a time.

## Course

Lessons are listed in `features/lecture/lessons.ts` (`GROUPS`), in the order a student
should follow them. The home page, side menu and Previous/Next buttons are all generated from
that list.

1. **Start here:** the big picture (animated five-step drawing).
2. **The tools:** GCD, Inverse mod m (Extended Euclid), Powers mod n (square and multiply).
3. **RSA:** RSA by hand, Why it works (Fermat, Euler), Signatures.
4. **Going further:** Miller-Rabin, Chinese Remainder Theorem.
5. **Break it:** factoring a small key, small e with several recipients, guessing a predictable message.
6. **Use it for real:** Keys (your own and other people’s), Messages and files (real keys, OAEP,
   hybrid, signing). A new contact or your own key can also be made on the messages page.
7. **Practice:** nine questions with hints and full solutions.

Every lesson starts with the same top: the idea, why the student needs it, the lecture slides it
follows, and a closed "Words you need" list. The numbers a lesson uses are folded into one line
("Numbers used ... Change the numbers"); the panel folds again after a successful calculation and
stays open on an error.

Page guides do not open by themselves. A first-time visitor is asked once whether to show them,
and the Page guide button opens one at any time.

## Tables follow the slides

- GCD: dividend = quotient x divisor + remainder, one row per division.
- Inverse: columns Q, A1, A2, A3, B1, B2, B3, starting from (1, 0, m) and (0, 1, b).
- Powers: the by-hand method (square, simplify, multiply the needed powers) and the lecture's table
  with rows i, b_i, c, f (Table 9.3).
- Miller-Rabin: n - 1 = 2^k q, then a^q, then repeated squaring, stopping as the slide's algorithm does.

`features/lecture/model.ts` and `advanced.ts` hold these as small independent BigInt functions.
Their tests compare them with the slide examples (550^-1 mod 1759 = 355, 7^560 mod 561, 88^7 mod 187
= 11, the n = 29 and n = 221 Miller-Rabin examples) and with the engine in `src/engine/math`.
`practice.test.ts` checks 300 random quizzes against independent math.

## Controls and motion

Primary actions (Next step, Calculate, Start) are large and solid; Back and Change the numbers are
outlined; Play slowly, Show all and Start over are plain text. The step bar stays at the bottom of the
screen while a table grows. Motion is limited to the newest row or card and the two SVG drawings
(`diagrams.tsx`), and stops when the system asks for reduced motion. Tabs use the arrow-key pattern.

## Birthday attacks and signatures

A hash collision happens when two distinct messages have the same digest. After
hashing k messages, there are k(k - 1)/2 possible pairs. This is why the generic
work to find any collision in an ideal b-bit hash is on the order of 2^(b/2).

RSA-PSS takes a message digest as part of its encoding, so the hash needs strong
collision resistance. [NIST lists SHA-256 at 128 bits of collision resistance](https://csrc.nist.gov/projects/hash-functions).
Finding a match for a particular existing digest is a fixed-target problem.
Factoring an RSA modulus is a separate problem covered by the small-key lesson.

## Older interfaces

The public site serves only the lecture view. The two earlier interfaces remain in the source for
regression tests and are included only in a `backup-test` build; their old addresses redirect to
the matching lecture page.

## Privacy

The Keys and Messages pages use the shared keyring and the existing engine. Private keys are
shown only on the owner's Keys page, "remember private keys" stays off by default, and downloads use the
existing file-name and envelope helpers.
