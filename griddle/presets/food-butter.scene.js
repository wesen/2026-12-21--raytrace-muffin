// Food: Butter curls light through its edges
import { scene, shape, pile, mm, cm } from "griddle";
import { studio, linen, walnut, butter } from "griddle/pantry";
export default scene("butter", s => {
  s.put("board", shape.box(cm(18), cm(1.6), cm(11), mm(3)).at(0, cm(0.8), 0).of(walnut));
  s.put("block", butter({ w: cm(6.4), h: cm(3), d: cm(3.4) }).spin(0.35).at(cm(-2.4), cm(8), 0).restOn(s.board));
  s.put("pats", pile(3, (i, r) => butter({ w: mm(33), h: mm(5), d: mm(31) }).nudge(r.pm(mm(5)), r.pm(mm(4))).spin(r.pm(0.5))).at(cm(4.6), cm(6), cm(1)).restOn(s.board));
  studio(s, { floor: linen, from: [0, cm(16), cm(40)], look: [0, cm(2.4), 0], lens: 85 });
});
