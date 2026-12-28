/** PGNs in chess.com's export format. */

/** A 3+2 blitz Game with a `[%clk]` after every move; White mates on move 4. */
export const CLOCKED_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.12.01"]
[White "alpha"]
[Black "beta"]
[Result "1-0"]
[TimeControl "180+2"]
[Termination "alpha won by checkmate"]

1. e4 {[%clk 0:03:01.5]} 1... e5 {[%clk 0:03:00.9]} 2. Bc4 {[%clk 0:02:59]} 2... Nc6 {[%clk 0:02:58.4]} 3. Qh5 {[%clk 0:02:57.2]} 3... Nf6 {[%clk 0:02:30.1]} 4. Qxf7# {[%clk 0:02:55]} 1-0
`;

/** The same Game with the clock missing on Black's second move. */
export const PARTLY_CLOCKED_PGN = CLOCKED_PGN.replace(
	"2... Nc6 {[%clk 0:02:58.4]}",
	"2... Nc6",
);

/** A Game with a promotion, a side line and no clocks. */
export const PROMOTION_PGN = `[Event "Live Chess"]
[Result "*"]

1. e4 d5 2. exd5 c6 (2... Qxd5 3. Nc3) 3. dxc6 Nf6 4. cxb7 Nbd7 5. bxa8=Q *
`;

export const ILLEGAL_PGN = `[Event "Live Chess"]

1. e4 e5 2. Ke3 Ke6 3. Qh8 *
`;
