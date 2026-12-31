import { cookies } from "next/headers";
import { connect } from "./access";
export { service } from "./service";
export async function session() {
  const jar = await cookies();
  return connect({
    getAll: () => jar.getAll(),
    setAll(items) {
      for (const { name, value, options } of items)
        jar.set(name, value, options);
    },
  });
}
