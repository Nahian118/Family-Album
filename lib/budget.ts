import { service } from "./server";
export async function budget(bucket: string, ceiling: number, seconds = 3600) {
  const { data, error } = await service().rpc("consume_budget", {
    bucket,
    ceiling,
    seconds,
  });
  if (error) throw error;
  return data === true;
}
