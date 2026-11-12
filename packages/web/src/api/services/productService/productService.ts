import { ProductsResponse } from "shared";
import type { IAPIClient } from "../../client";

export class ProductService {
  private readonly client: IAPIClient;

  constructor(client: IAPIClient) {
    this.client = client;
  }

  // Current prices from the database (GET /api/products) — the only source of prices on the site.
  async list() {
    const res = await this.client.get("products");
    return ProductsResponse.parse(res).products;
  }
}
