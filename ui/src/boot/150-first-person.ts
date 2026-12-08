// Boot step 150: K6-15: first-person text swap.
import { installFirstPerson } from "../pages/chat/first-person-boot.ts";

export function install(): void {
  installFirstPerson();
}
