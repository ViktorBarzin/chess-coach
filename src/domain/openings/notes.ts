/**
 * Style notes by opening family (spec 003, `opening-info.style-note`;
 * research R7). Written once, by hand; nothing is generated at run time.
 * The families are the 60 that scripts/rank-opening-families.ts ranks
 * first by named lines in the list; research R7 holds the ranking.
 */

/** About 60 notes, 2 to 3 sentences each, keyed by family. */
export const OPENING_NOTES: Record<string, string> = {
	"Sicilian Defense":
		"Black answers 1.e4 with 1...c5 and fights for d4 from the side, choosing an unbalanced game over a symmetrical one. In the Open Sicilian, after d4 and ...cxd4, Black gets a central pawn majority and the half-open c-file, while White gets a lead in development and attacking chances on the kingside. The two sides often attack on opposite wings, so move order and timing matter.",
	"Ruy Lopez":
		"White develops with 3.Bb5, putting pressure on the knight that defends e5, and aims for a strong center with c3 and d4. The play is slow and strategic: White often reroutes the queen's knight through d2 and f1 to the kingside, while Black chooses between holding e5 solidly and queenside counterplay with ...a6 and ...b5.",
	"French Defense":
		"Black meets 1.e4 with 1...e6 and 2...d5, accepting less space and a passive light-squared bishop for a solid pawn chain. White often gains space with e5, and Black attacks the chain with ...c5 and ...f6. Most plans revolve around the d4 and e5 squares and the base of each side's pawn chain.",
	"Queen's Gambit Declined":
		"Black holds d5 with ...e6 and keeps a solid, classical center instead of taking the c4 pawn. The cost is a light-squared bishop shut in behind e6, so freeing breaks with ...c5 or ...e5, or a fianchetto with ...b6, are recurring themes. White often plays for the minority attack on the queenside in the Exchange Variation, or for central pressure with Bg5 and Rc1.",
	"King's Gambit":
		"White offers the f-pawn with 2.f4 to deflect Black's e-pawn, open the f-file and build a big center with d4. The play is sharp and tactical: when Black accepts, Black either tries to keep the pawn with ...g5 or returns it with ...d5 for quick development. When Black declines, a common plan is ...Bc5, which stops White from castling short.",
	"Italian Game":
		"White develops the bishop to c4, aiming at f7, and builds the game around the center. Modern practice favours slow plans with c3, d3 and a gradual expansion, while the Evans Gambit and the Two Knights Defense lead to open, tactical positions.",
	"English Opening":
		"White starts with 1.c4 and controls d5 from the flank, often with a kingside fianchetto. The game is flexible and positional: it can transpose into queen's pawn openings, or become a reversed Sicilian after 1...e5, where White plays with an extra tempo.",
	"King's Indian Defense":
		"Black lets White build a big pawn center, fianchettoes the king's bishop and then strikes back with ...e5 or ...c5. In the main lines the center locks after d5, and both sides race on opposite wings: White pushes on the queenside with c5, while Black storms the kingside with ...f5, ...f4 and ...g5.",
	"Caro-Kann Defense":
		"Black meets 1.e4 with 1...c6 and 2...d5, aiming for a solid structure in which the light-squared bishop develops before ...e6. The positions are sound and often lead to good endgames for Black, while White tries to use extra space, as in the Advance Variation, or a lead in development.",
	"Nimzo-Indian Defense":
		"Black pins the knight on c3 with 3...Bb4 and fights for the e4 square with pieces rather than pawns. Black is often willing to give the bishop pair to double White's c-pawns, then plays against those pawns and on the light squares. White tries to make the bishop pair and the center count.",
	"Queen's Pawn Game":
		"This name covers 1.d4 positions that leave the main gambits and defenses, often with Nf3, e3 or Bf4 instead of an early c4. The plans are usually quiet: White develops and builds a solid center, and Black can equalize with natural development. Knowing the typical pawn structures matters more than memorized theory here.",
	"Queen's Indian Defense":
		"Black fianchettoes the queen's bishop with ...b6 and fights for the e4 square. It is a solid, flexible defense in which Black aims for a sound position and later counterplay with ...c5 or ...d5. White often answers with a fianchetto of its own, or with an early a3 to stop ...Bb4.",
	"Semi-Slav Defense":
		"Black supports d5 with both ...c6 and ...e6, keeping the option of taking on c4 and expanding with ...b5. It leads to some of the sharpest lines in queen's pawn openings, such as the Meran and the Botvinnik Variation. Quieter plans with ...Nbd7 and a later ...e5 or ...c5 free Black's game.",
	"Dutch Defense":
		"Black answers 1.d4 with 1...f5 to control e4 and gain space on the kingside. Black often aims for a kingside attack, either in the Stonewall with pawns on d5, e6 and f5, or in the Leningrad with a fianchetto. White plays against the weakened e6 square and the light squares around Black's king.",
	"Benoni Defense":
		"Black plays ...c5 against d4, and after d5 the game has an unbalanced structure: Black has a queenside pawn majority, White a central one. In the Modern Benoni, Black fianchettoes the king's bishop and plays for ...b5, while White aims for the central break e5. The play is sharp and dynamic.",
	"Queen's Gambit Accepted":
		"Black takes the c4 pawn, not to keep it but to gain time for free development, then strikes the center with ...c5 or ...e5. White usually regains the pawn quickly and keeps a central majority. The game often turns on whether White's central or isolated d-pawn is a strength or a weakness.",
	"Grünfeld Defense":
		"Black lets White build a big pawn center with e4 and then attacks it with pieces and pawns, using the bishop on g7 and the ...c5 break. In the Exchange Variation, White has a strong center while Black has pressure on d4 and a queenside majority, which often matters in the endgame.",
	"Alekhine Defense":
		"Black attacks the e4 pawn with 1...Nf6, inviting White to chase the knight with pawns and build a big center. Black then undermines that center with ...d6, ...c5 or ...Nc6, so White's center can become either a strength or an overextended target.",
	"Vienna Game":
		"White develops with 2.Nc3 and often plays an early f4, like a delayed King's Gambit. Black can counter in the center with ...Nf6 and ...d5, or develop with ...Nc6 and ...Bc5. The gambit lines lead to tactics, while quiet lines with g3 and Bg2 are positional.",
	"Indian Defense":
		"This name covers 1.d4 Nf6 positions that do not yet follow a main defense, including side lines such as the Budapest Gambit and early Bf4 or Bg5 systems. Black keeps a choice of setup, and the plans depend on the structure that follows.",
	"Scotch Game":
		"White opens the center at once with 3.d4, exchanges the e5 pawn and gets an open game. Black usually develops quickly with ...Bc5 or ...Nf6 and puts pressure on the knight on d4. In the main line with 4...Nf6 5.Nxc6 bxc6 6.e5, Black's pawns are split but Black gets open lines and active pieces.",
	"Slav Defense":
		"Black supports d5 with ...c6, which keeps the light-squared bishop free to develop to f5 or g4 before ...e6. It is one of the most solid answers to the Queen's Gambit. In many lines Black takes on c4 and either holds the pawn with ...b5 or gives it back for easy development.",
	"Petrov's Defense":
		"Black answers 2.Nf3 with the counterattack 2...Nf6 instead of defending e5. The positions are often symmetrical, with early piece exchanges and a solid structure that is hard to break. After 3.Nxe5, Black must play 3...d6 before taking on e4.",
	"Four Knights Game":
		"Both sides develop their knights to c3, f3, c6 and f6 and play a classical, symmetrical game. White often chooses the Spanish line with 4.Bb5 or the Scotch line with 4.d4, while Black can stay symmetrical or go for the sharp Rubinstein Variation with 4...Nd4.",
	"Blackmar-Diemer Gambit":
		"White gives a pawn with 1.d4 d5 2.e4 dxe4 3.Nc3 and f3 to open the f-file and develop quickly for a kingside attack. Black can accept and keep the pawn with a solid setup such as ...Bf5 or ...e6. Declining leads to calmer positions close to the French or the Caro-Kann.",
	"Zukertort Opening":
		"This name covers 1.Nf3 positions that do not yet commit to a known system. White keeps the option of transposing to queen's pawn openings, the English or the Réti, depending on Black's reply.",
	"Scandinavian Defense":
		"Black hits e4 at once with 1...d5, and after 2.exd5 recaptures with the queen or the knight. Black accepts some lost time when the queen is chased, often by Nc3, in return for a clear structure and easy development. The positions resemble a Caro-Kann with the bishop outside the pawn chain.",
	"Philidor Defense":
		"Black defends e5 with 2...d6, a solid but somewhat passive setup. Black often plays the Hanham setup with ...Nf6, ...Nbd7, ...Be7 and ...c6 to hold e5, while White uses extra space and tries to show that Black's pieces are cramped.",
	"Réti Opening":
		"White starts with Nf3 and c4, often with a kingside fianchetto, and attacks Black's center from the flanks instead of occupying it. The idea is to invite Black to build a big center and then undermine it.",
	"Nimzowitsch Defense":
		"Black answers 1.e4 with 1...Nc6, inviting White to build a center and then hitting it with ...d5 or ...e5. It is less studied than the main defenses, so it steers the game away from main line theory, but White gets a free hand in the center if Black is slow.",
	"Bishop's Opening":
		"White develops 2.Bc4 before Nf3, aiming at f7 and keeping the f-pawn free for a later f4. It often transposes to the Italian Game or the Vienna Game, and its quiet lines with d3 and c3 resemble a slow Italian.",
	"Modern Defense":
		"Black fianchettoes the king's bishop with 1...g6 and lets White build a center, delaying ...Nf6 to keep options such as ...d6, ...c6 or ...a6 and ...b5. It is a flexible, hypermodern defense in which Black counterattacks the center later with ...c5 or ...e5.",
	"King's Pawn Game":
		"This name covers 1.e4 and 1.e4 e5 positions that leave the main openings, such as 2.Ne2, 2.d3 or 2.f3. Black usually equalizes with simple development and control of the center.",
	"Van Geet Opening":
		"White starts with 1.Nc3, developing a piece while keeping central pawn moves open. It often transposes to standard openings after e4 or d4, or leads to offbeat gambits. Black can claim the center with ...d5 or ...e5 and develop naturally.",
	"Pterodactyl Defense":
		"Black fianchettoes the king's bishop and plays an early ...c5 and ...Qa5, putting pressure on the dark squares and the knight on c3. It is a rare and aggressive relative of the Modern Defense that aims for quick counterplay.",
	"Catalan Opening":
		"White combines d4 and c4 with a kingside fianchetto, aiming the bishop on g2 down the long diagonal at Black's queenside. White often gives the c4 pawn for long-term pressure. Black chooses between holding the pawn, returning it to free the game, or playing solidly with ...c6 and ...Nbd7.",
	"Bird Opening":
		"White starts with 1.f4 to control e5, often with a kingside fianchetto or a reversed Dutch setup. Black can answer with the sharp From's Gambit, 1...e5, or with a calm setup based on ...d5 and ...g6.",
	"Pirc Defense":
		"Black plays 1...d6 and 2...Nf6 with a kingside fianchetto, lets White build a center and then hits it with ...e5 or ...c5. White has several attacking setups, such as the Austrian Attack with f4 or the 150 Attack with Be3 and Qd2, so Black must time the counterattack well.",
	"Polish Opening":
		"White starts with 1.b4, gaining space on the queenside and aiming the bishop from b2 down the long diagonal. The b4 pawn can become a target, so White often supports it with a3 or c3. Black usually builds a classical center with ...e5 or ...d5.",
	"King's Indian Attack":
		"White sets up Nf3, g3, Bg2, O-O, d3 and e4, a King's Indian Defense with an extra tempo. It is a system rather than a line: against French or Sicilian setups White often pushes e5 and attacks on the kingside, while Black plays for queenside expansion.",
	"Tarrasch Defense":
		"Black plays ...c5 against the Queen's Gambit and accepts an isolated d-pawn in return for free piece play. The isolated pawn gives Black active pieces and central space, but it can become a weakness in the endgame, so Black looks for dynamic chances in the middlegame.",
	"Latvian Gambit":
		"Black answers 2.Nf3 with 2...f5, a risky gambit that aims to open lines against White's king. With accurate play, such as 3.Nxe5, White is better, but the positions are sharp and full of traps for both sides.",
	"Neo-Grünfeld Defense":
		"Black plays a Grünfeld setup with ...g6 and ...d5 when White has not played Nc3, often against a kingside fianchetto with g3 and Bg2. The game is calmer than the main Grünfeld, and Black fights for the center with the bishop on g7 and ...c5 or ...c6.",
	"Benko Gambit":
		"After 1.d4 Nf6 2.c4 c5 3.d5, Black gives a pawn with 3...b5 to open the a- and b-files against White's queenside. Black's compensation is long-term pressure from rooks on those files and the bishop on the long diagonal, so it often lasts into the endgame.",
	"Bogo-Indian Defense":
		"After 1.d4 Nf6 2.c4 e6 3.Nf3, Black checks with 3...Bb4+, a quieter relative of the Nimzo-Indian. Black aims for solid development and may trade the bishop for a knight, with later play based on ...d5, or on ...d6 and ...e5.",
	"Grob Opening":
		"White starts with 1.g4, an aggressive but weakening move that aims the bishop from g2 at Black's queenside. Black can take the center with ...d5 and ...e5 and target the loose kingside, so White relies on tricks along the long diagonal.",
	"Hungarian Opening":
		"White starts with 1.g3 and fianchettoes the king's bishop, keeping central decisions open. It often transposes to the King's Indian Attack, the English or the Catalan, and Black can take the center with ...d5 and ...e5.",
	"Center Game":
		"White plays 2.d4, and after 2...exd4 3.Qxd4 the queen recaptures at once. The queen is exposed to ...Nc6 with tempo, so White usually brings it to e3 and castles long for an attack, while Black develops quickly and attacks the e4 pawn.",
	"Nimzo-Larsen Attack":
		"White starts with 1.b3 and fianchettoes the queen's bishop to control e5 and the long diagonal. It is a flexible, positional system; Black can take the center with ...e5 or ...d5 but must watch the pressure along the diagonal.",
	"Englund Gambit":
		"Black answers 1.d4 with 1...e5, a gambit that relies on traps more than on sound compensation. After 2.dxe5 Black often plays ...Nc6 and ...Qe7 to win the pawn back or set up ...Qb4+ tricks, but calm development keeps White better.",
	"Ponziani Opening":
		"White plays 3.c3 to prepare d4 and build a classical pawn center. Because c3 takes the natural square of White's queen's knight, Black can react sharply with ...d5 or ...Nf6 and attack e4.",
	"Old Indian Defense":
		"Black plays ...Nf6, ...d6 and ...e5 with the king's bishop on e7 instead of g7. It is solid but a little passive; Black holds e5 firmly and later looks for play with ...c6 or ...exd4.",
	"Rat Defense":
		"Black opens with ...d6, keeping options for a Pirc, Philidor or Old Indian setup. Against 1.d4 and 2.c4 Black can push ...e5 at once, as in the English Rat, for quick central play.",
	"Trompowsky Attack":
		"White plays 1.d4 Nf6 2.Bg5, offering to double Black's pawns with Bxf6. It avoids main line theory and gives unbalanced positions; Black often answers with ...Ne4, ...e6 or ...c5 to fight for the dark squares.",
	"Kádas Opening":
		"White starts with 1.h4, a flank move that does little for the center. Black can claim the center with ...d5 and ...e5 and develop naturally.",
	"London System":
		"White sets up d4, Bf4, e3, Nf3, c3 and Bd3 against almost any reply, a solid system with a pyramid pawn structure. White often places a knight on e5 and aims at the kingside, while Black's best counterplay comes from ...c5 and pressure on b2 with ...Qb6.",
	"Owen Defense":
		"Black plays 1...b6 and fianchettoes the queen's bishop to hit e4 along the long diagonal. White can build a big center, so Black needs counterplay against it with ...e6 and ...c5, or with ...f5.",
	"Danish Gambit":
		"White offers two pawns with 2.d4 exd4 3.c3 to put both bishops on open diagonals aimed at Black's king. Black can accept and defend accurately, or give material back with ...d5 for a calm game.",
	"Richter-Veresov Attack":
		"White plays d4, Nc3 and Bg5 against ...d5 and ...Nf6, blocking the c-pawn but developing quickly. White often aims for e4 and a kingside attack, while Black can strike in the center with ...c5 or ...e5.",
	"English Defense":
		"Black plays ...b6 and ...Bb7 early against d4 and c4, aiming the bishop at e4 along the long diagonal. If White takes the center with e4, Black attacks it with ...Bb4, ...f5 or ...c5, which gives sharp, unbalanced play.",
};

/** Folds a variant family, such as "King's Gambit Accepted", into the family whose note it shares. */
export const NOTE_FAMILY: Record<string, string> = {
	"King's Gambit Accepted": "King's Gambit",
	"King's Gambit Declined": "King's Gambit",
	"Blackmar-Diemer Gambit Accepted": "Blackmar-Diemer Gambit",
	"Blackmar-Diemer Gambit Declined": "Blackmar-Diemer Gambit",
	"Benko Gambit Accepted": "Benko Gambit",
	"Benko Gambit Declined": "Benko Gambit",
	"Latvian Gambit Accepted": "Latvian Gambit",
	"Englund Gambit Declined": "Englund Gambit",
	"Danish Gambit Accepted": "Danish Gambit",
	"Danish Gambit Declined": "Danish Gambit",
	"Semi-Slav Defense Accepted": "Semi-Slav Defense",
	"Center Game Accepted": "Center Game",
	"Vienna Gambit, with Max Lange Defense": "Vienna Game",
	"Queen's Indian Defense, with e3": "Queen's Indian Defense",
	"Queen's Indian Defense, with e3, Bb4+ Line": "Queen's Indian Defense",
	"Queen's Indian Accelerated": "Queen's Indian Defense",
	"London System, with Be2": "London System",
	"London System, with Bd3": "London System",
	"King's Indian Attack, with Bf5": "King's Indian Attack",
	"King's Indian Attack, with e6": "King's Indian Attack",
	"Polish Opening, with d5": "Polish Opening",
	"Robatsch Defense": "Modern Defense",
};
