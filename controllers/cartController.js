import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Utility function to convert BigInt to Number in objects
const convertBigIntToNumber = (obj) => {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'bigint') return Number(obj);
  if (Array.isArray(obj)) {
    return obj.map(item => convertBigIntToNumber(item));
  }
  if (typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj).map(([key, value]) => [key, convertBigIntToNumber(value)])
    );
  }
  return obj;
};

const addToCart = async (req, res) => {
  try {
    const { productId, quantity = 1, selectedSize, selectedColor } = req.body;
    const userId = req.userId;

    if (!productId || isNaN(quantity) || quantity < 1 || !selectedSize || !selectedColor) {
      return res.status(400).json({ success: false, message: 'Invalid productId, quantity, selectedSize, or selectedColor' });
    }

    const product = await prisma.product.findUnique({ 
      where: { id: productId },
      select: { id: true, name: true, price: true, originalPrice: true, images: true, category: true, availability: true, sizes: true, colors: true }
    });
    if (!product || !product.availability) {
      return res.status(404).json({ success: false, message: 'Product not found or unavailable' });
    }

    if (!product.sizes.includes(selectedSize)) {
      return res.status(400).json({ success: false, message: `Selected size ${selectedSize} not available for this product` });
    }
    if (!product.colors.includes(selectedColor)) {
      return res.status(400).json({ success: false, message: `Selected color ${selectedColor} not available for this product` });
    }

    const cart = await prisma.cart.upsert({
      where: { userId: userId },
      create: { userId: userId },
      update: {},
      include: { items: true },
    });

    const existingItem = await prisma.cartItem.findFirst({
      where: { 
        cartId: cart.id, 
        productId, 
        selectedSize, 
        selectedColor 
      }
    });

    let cartItem;
    if (existingItem) {
      cartItem = await prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { 
          quantity: { increment: parseInt(quantity) },
          // No need to update size/color as they match
        },
        include: { product: true },
      });
    } else {
      cartItem = await prisma.cartItem.create({
        data: { 
          cartId: cart.id, 
          productId, 
          quantity: parseInt(quantity),
          selectedSize,
          selectedColor
        },
        include: { product: true },
      });
    }

    const convertedCartItem = convertBigIntToNumber(cartItem);

    return res.status(201).json({
      success: true,
      cartItem: {
        id: convertedCartItem.id,
        productId: convertedCartItem.productId,
        quantity: convertedCartItem.quantity,
        selectedSize: convertedCartItem.selectedSize,
        selectedColor: convertedCartItem.selectedColor,
        product: {
          id: convertedCartItem.product.id,
          name: convertedCartItem.product.name,
          price: convertedCartItem.product.price,
          originalPrice: convertedCartItem.product.originalPrice,
          images: convertedCartItem.product.images,
          category: convertedCartItem.product.category,
        },
      },
    });
  } catch (error) {
    console.error('Add to Cart Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to add to cart' });
  }
};

const getCart = async (req, res) => {
  try {
    const paramUserId = req.params.userId;
    const tokenUserId = req.userId;

    if (paramUserId !== tokenUserId) {
      return res.status(403).json({ success: false, message: 'Unauthorized access to cart' });
    }

    const cart = await prisma.cart.findUnique({
      where: { userId: tokenUserId },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                price: true,
                originalPrice: true,
                images: true,
                category: true,
                availability: true,
              },
            },
          },
        },
      },
    });

    const convertedCart = convertBigIntToNumber(cart);

    return res.status(200).json({
      success: true,
      message: cart ? 'Cart retrieved' : 'Cart is empty',
      cart: {
        id: convertedCart?.id || null,
        userId: tokenUserId,
        items: convertedCart?.items.map(item => ({
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          selectedSize: item.selectedSize,
          selectedColor: item.selectedColor,
          product: {
            id: item.product.id,
            name: item.product.name,
            price: item.product.price,
            originalPrice: item.product.originalPrice,
            images: item.product.images,
            category: item.product.category,
            availability: item.product.availability,
          },
        })) || [],
      },
    });
  } catch (error) {
    console.error('Get Cart Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve cart' });
  }
};

const updateCartItem = async (req, res) => {
  try {
    const { productId, quantity, selectedSize, selectedColor } = req.body;
    const userId = req.userId;

    if (!productId || isNaN(quantity) || quantity < 1 || !selectedSize || !selectedColor) {
      return res.status(400).json({ success: false, message: 'Invalid productId, quantity, selectedSize, or selectedColor' });
    }

    const product = await prisma.product.findUnique({ 
      where: { id: productId },
      select: { sizes: true, colors: true }
    });
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    if (!product.sizes.includes(selectedSize)) {
      return res.status(400).json({ success: false, message: `Selected size ${selectedSize} not available for this product` });
    }
    if (!product.colors.includes(selectedColor)) {
      return res.status(400).json({ success: false, message: `Selected color ${selectedColor} not available for this product` });
    }

    const cart = await prisma.cart.findUnique({
      where: { userId: userId },
    });

    if (!cart) {
      return res.status(404).json({ success: false, message: 'Cart not found' });
    }

    const existingItem = await prisma.cartItem.findFirst({
      where: { 
        cartId: cart.id, 
        productId, 
        selectedSize, 
        selectedColor 
      }
    });

    if (!existingItem) {
      return res.status(404).json({ success: false, message: 'Cart item not found' });
    }

    const updatedCartItem = await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: { 
        quantity: parseInt(quantity),
        // Note: If changing size/color, this would require removing old and adding new; here we assume same size/color for update
      },
      include: { product: true },
    });

    const convertedCartItem = convertBigIntToNumber(updatedCartItem);

    return res.status(200).json({
      success: true,
      message: 'Cart item updated',
      cartItem: {
        id: convertedCartItem.id,
        productId: convertedCartItem.productId,
        quantity: convertedCartItem.quantity,
        selectedSize: convertedCartItem.selectedSize,
        selectedColor: convertedCartItem.selectedColor,
        product: {
          id: convertedCartItem.product.id,
          name: convertedCartItem.product.name,
          price: convertedCartItem.product.price,
          originalPrice: convertedCartItem.product.originalPrice,
          images: convertedCartItem.product.images,
        },
      },
    });
  } catch (error) {
    console.error('Update Cart Item Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update cart item' });
  }
};

const removeCartItem = async (req, res) => {
  try {
    const { productId, selectedSize, selectedColor } = req.body;
    const userId = req.userId;

    if (!productId || !selectedSize || !selectedColor) {
      return res.status(400).json({ success: false, message: 'Invalid productId, selectedSize, or selectedColor' });
    }

    const cart = await prisma.cart.findUnique({
      where: { userId: userId },
    });

    if (!cart) {
      return res.status(404).json({ success: false, message: 'Cart not found' });
    }

    const existingItem = await prisma.cartItem.findFirst({
      where: { 
        cartId: cart.id, 
        productId, 
        selectedSize, 
        selectedColor 
      }
    });

    if (!existingItem) {
      return res.status(404).json({ success: false, message: 'Cart item not found' });
    }

    await prisma.cartItem.delete({
      where: { id: existingItem.id },
    });

    return res.status(200).json({
      success: true,
      message: 'Item removed from cart',
    });
  } catch (error) {
    console.error('Remove Cart Item Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to remove cart item' });
  }
};

export { addToCart, getCart, updateCartItem, removeCartItem };