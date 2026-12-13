import type { Mutate, Session, Ticket } from "../shared/api";

export type Panel = {
  t: Ticket;
  zone: string;
  mutate: Mutate;
  busy: boolean;
  mode: Session["mode"];
};
