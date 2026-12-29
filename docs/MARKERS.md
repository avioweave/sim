# Aviation markers on power lines (`build/markers.py`, in tall span records)

FAA AC 70/7460-1M ch. 3 and 11: marker balls 36 in on extensive spans, 20 or 12 in on short ones, equally spaced,
aviation orange / white / yellow alternating with orange at both ends (all orange when fewer than 4); expected on
lines near airports and across rivers, canyons and lakes; lighted (steady red) markers on lines of 69 kV and up in
those places. Evidence order:
1. **Real FAA Digital Obstacle File entries** (public domain): 13 CATENARY entries in the box (200-307 ft AGL, i.e.
   high wires over valleys); 11 match a transmission span within 150 m: 10 marked as the DOF says (marking S =
   spherical markers), 1 left unmarked (marking U = unknown). Their lighting codes are N / U, so no catenary or
   L-864/L-885/L-866 lights are drawn for them.
2. **Inferred from FAA guidance** only where no DOF entry covers a span: 5 transmission spans crossing the
   Shenandoah forks, 5 within 1,500 ft (457 m) of the FRR runway, 4 more than 200 ft (61 m) above a valley (some
   are the parallel circuit next to a DOF-marked span). These 14 also get lighted markers (steady red at night).
Sizes used: span >= 300 m: 36 in at <= 61 m spacing; 100-300 m: 20 in at <= 45 m; shorter: 12 in at <= 30 m.
Total 24 marked spans, 148 marker balls. The debug overlay and the Credits label them "markers (FAA DOF)" or
"markers (inferred from FAA guidance)" (there is no hover tool in the sim yet).
