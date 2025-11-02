import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export const getWishlist = async (req, res) => {
  try {
    const userId = req.userId; // Use authenticated userId for security

    const wishlist = await prisma.wishlist.findUnique({
      where: { userId },
      include: { 
        items: { 
          include: { 
            product: true 
          } 
        } 
      },
    });

    if (!wishlist) {
      // Create empty wishlist if none exists
      const newWishlist = await prisma.wishlist.create({
        data: { userId, itemLimit: 10 },
        include: { items: true },
      });
      return res.json({ success: true, wishlist: newWishlist });
    }

    return res.json({ success: true, wishlist });
  } catch (error) {
    console.error("Get Wishlist Error:", error.message, error.stack);
    return res.status(500).json({ success: false, message: "Failed to fetch wishlist" });
  }
};

// Add other wishlist methods if needed (add, remove, etc.)
export const addToWishlist = async (req, res) => {
  try {
    const { productId } = req.body;
    const userId = req.userId;

    if (!productId) {
      return res.status(400).json({ success: false, message: "Product ID is required" });
    }

    const wishlist = await prisma.wishlist.upsert({
      where: { userId },
      create: { userId, itemLimit: 10 },
      update: {},
    });

    const existingItem = await prisma.wishlistItem.findUnique({
      where: {
        wishlistId_productId: { wishlistId: wishlist.id, productId },
      },
    });

    if (existingItem) {
      return res.status(400).json({ success: false, message: "Item already in wishlist" });
    }

    // Check limit
    const currentItems = await prisma.wishlistItem.count({ where: { wishlistId: wishlist.id } });
    if (currentItems >= wishlist.itemLimit) {
      return res.status(400).json({ success: false, message: "Wishlist is full" });
    }

    const wishlistItem = await prisma.wishlistItem.create({
      data: { wishlistId: wishlist.id, productId },
      include: { product: true },
    });

    return res.json({ success: true, wishlistItem });
  } catch (error) {
    console.error("Add to Wishlist Error:", error.message);
    return res.status(500).json({ success: false, message: "Failed to add to wishlist" });
  }
};

export const removeFromWishlist = async (req, res) => {
  try {
    const { productId } = req.body;
    const userId = req.userId;

    if (!productId) {
      return res.status(400).json({ success: false, message: "Product ID is required" });
    }

    const wishlist = await prisma.wishlist.findUnique({ where: { userId } });
    if (!wishlist) {
      return res.status(404).json({ success: false, message: "Wishlist not found" });
    }

    const deletedItem = await prisma.wishlistItem.deleteMany({
      where: {
        wishlistId: wishlist.id,
        productId,
      },
    });

    if (deletedItem.count === 0) {
      return res.status(404).json({ success: false, message: "Item not found in wishlist" });
    }

    return res.json({ success: true, message: "Item removed from wishlist" });
  } catch (error) {
    console.error("Remove from Wishlist Error:", error.message);
    return res.status(500).json({ success: false, message: "Failed to remove from wishlist" });
  }
};