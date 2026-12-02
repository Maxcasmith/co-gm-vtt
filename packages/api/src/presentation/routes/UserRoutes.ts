import { Router, type Router as RouterType } from "express";
import { Container } from "@/presentation/containers";
import { creditBalance } from "@/credits.ts";
import {
  jwtMiddleware,
  type AuthenticatedRequest,
} from "@/presentation/middleware/AuthMiddleware/AuthMiddleware";

const router: RouterType = Router();

router.get("/users/me", jwtMiddleware, async (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: "User not authenticated" });
    return;
  }

  const user = await Container.auth.userRepository.findById(req.user.sub);

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [products, permissions] = await Promise.all([
    Container.auth.userProductRepository.findCodesByUserId(req.user.sub),
    Container.auth.userPermissionRepository.findCodesByUserId(req.user.sub),
  ]);

  res.json({ ...user.present(), products, permissions });
});

/** The signed-in account's AI credits (credits.ts): the game owner's counter in the in-game command palette. */
router.get("/credits", jwtMiddleware, async (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: "User not authenticated" });
    return;
  }
  res.json(await creditBalance(req.user.sub));
});

export default router;
