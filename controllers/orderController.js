import { PrismaClient } from '@prisma/client';
import transporter from '../config/transporter.js';

const prisma = new PrismaClient();

const createOrder = async (req, res) => {
  try {
    const { items, totalPrice, shippingAddress, paymentMethod, taxes = 0, shippingFee = 0 } = req.body;
    const userId = req.userId;

    if (!userId || !items || !Array.isArray(items) || items.length === 0 || !totalPrice || !shippingAddress || !paymentMethod) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }

    for (const item of items) {
      if (!item.productId || !item.quantity || isNaN(item.quantity) || item.quantity < 1 || !item.price || !item.selectedSize || !item.selectedColor) {
        return res.status(400).json({ success: false, message: 'Invalid item data: productId, quantity, price, selectedSize, and selectedColor are required' });
      }
      const product = await prisma.product.findUnique({ where: { id: item.productId } });
      if (!product || !product.availability) {
        return res.status(404).json({ success: false, message: `Product ${item.productId} not found or unavailable` });
      }
      if (item.price !== product.price) {
        return res.status(400).json({ success: false, message: `Price mismatch for product ${item.productId}` });
      }
      if (!product.sizes.includes(item.selectedSize)) {
        return res.status(400).json({ success: false, message: `Selected size ${item.selectedSize} not available for product ${item.productId}` });
      }
      if (!product.colors.includes(item.selectedColor)) {
        return res.status(400).json({ success: false, message: `Selected color ${item.selectedColor} not available for product ${item.productId}` });
      }
    }

    const calculatedSubtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const calculatedTotal = calculatedSubtotal + taxes + shippingFee;
    if (Math.abs(calculatedTotal - totalPrice) > 0.01) {
      return res.status(400).json({ success: false, message: 'Total price mismatch' });
    }

    const order = await prisma.$transaction(async (tx) => {
      const orderData = await tx.order.create({
        data: {
          userId,
          totalPrice,
          shippingAddress,
          paymentMethod,
          taxes,
          shippingFee,
          items: {
            create: items.map(item => ({
              productId: item.productId,
              quantity: item.quantity,
              price: item.price,
              selectedSize: item.selectedSize,
              selectedColor: item.selectedColor,
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });

      const cart = await tx.cart.findUnique({ where: { userId } });
      if (cart) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      }

      return orderData;
    });

    // Fetch user details for email
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, mobileNumber: true },
    });

    // Prepare email content in plain text
    const itemDetails = order.items
      .map(item => `Product: ${item.product.name}, Size: ${item.selectedSize}, Color: ${item.selectedColor}, Quantity: ${item.quantity}, Price: PKR ${item.price.toFixed(2)}`)
      .join('\n');
    const emailContent = `
New Order Placed - Order ID: ${order.id}
User Details:
  Name: ${user?.name || 'Unknown'}
  Email: ${user?.email || 'Unknown'}
  Phone Number: ${user?.mobileNumber || 'Not provided'}
  Shipping Address: ${order.shippingAddress}
Order Details:
${itemDetails}
Total Bill:
  Subtotal: PKR ${calculatedSubtotal.toFixed(2)}
  Taxes: PKR ${order.taxes.toFixed(2)}
  Shipping Fee: PKR ${order.shippingFee.toFixed(2)}
  Total: PKR ${order.totalPrice.toFixed(2)}
Payment Method: ${order.paymentMethod}
Order Date: ${order.createdAt.toISOString()}
`;

    // Send emails (don't block order creation if emails fail)
    setTimeout(async () => {
      try {
        // Send email to customer
        if (user?.email) {
          await transporter.sendMail({
            from: `"VibeChecking Store" <${process.env.SMTP_USER}>`,
            to: user.email,
            subject: `Order Confirmation #${order.id.substring(0, 8)} - VibeChecking`,
            text: `Hello ${user.name},\n\nThank you for your order at VibeChecking!\n\nOrder ID: #${order.id.substring(0, 8)}\n\nShipping Address:\n${order.shippingAddress}\n\nOrder Items:\n${itemDetails}\n\nOrder Total:\nSubtotal: PKR ${calculatedSubtotal.toFixed(2)}\nTaxes: PKR ${order.taxes.toFixed(2)}\nShipping Fee: PKR ${order.shippingFee.toFixed(2)}\nTotal: PKR ${order.totalPrice.toFixed(2)}\n\nPayment Method: ${order.paymentMethod}\n\nWe'll contact you soon regarding your order status.\n\nThank you for shopping with VibeChecking!\n\nBest regards,\nVibeChecking Team`,
          });
          console.log('Order confirmation email sent to customer:', user.email);
        }

        // Send email to admin
        await transporter.sendMail({
          from: `"VibeChecking Store" <${process.env.SMTP_USER}>`,
          to: process.env.SENDER_EMAIL,
          subject: `New Order Placed - Order ID: ${order.id}`,
          text: emailContent,
        });
        console.log('Order notification email sent to admin:', process.env.SENDER_EMAIL);
      } catch (emailError) {
        console.error('Failed to send order confirmation emails:', emailError);
      }
    }, 0);

    return res.status(201).json({
      success: true,
      message: 'Order placed',
      order: {
        id: order.id,
        userId: order.userId,
        totalPrice: order.totalPrice,
        status: order.status,
        paymentStatus: order.paymentStatus,
        shippingAddress: order.shippingAddress,
        paymentMethod: order.paymentMethod,
        taxes: order.taxes,
        shippingFee: order.shippingFee,
        createdAt: order.createdAt,
        items: order.items.map(item => ({
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          price: item.price,
          selectedSize: item.selectedSize,
          selectedColor: item.selectedColor,
          product: {
            id: item.product.id,
            name: item.product.name,
            images: item.product.images,
          },
        })),
      },
    });
  } catch (error) {
    console.error('Create Order Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to place order' });
  }
};

const getUserOrders = async (req, res) => {
  try {
    const userId = req.userId; 

    if (!userId) {
      return res.status(400).json({ success: false, message: 'Invalid userId' });
    }

    const orders = await prisma.order.findMany({
      where: { userId },
      include: {
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                images: true,
                price: true,
                originalPrice: true,
              },
            },
          },
        },
        payment: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.status(200).json({
      success: true,
      message: 'Orders retrieved',
      orders: orders.map(order => ({
        id: order.id,
        userId: order.userId,
        totalPrice: order.totalPrice,
        status: order.status,
        paymentStatus: order.paymentStatus,
        shippingAddress: order.shippingAddress,
        paymentMethod: order.paymentMethod,
        shippingMethod: order.shippingMethod,
        trackingId: order.trackingId,
        estimatedDelivery: order.estimatedDelivery,
        taxes: order.taxes,
        shippingFee: order.shippingFee,
        createdAt: order.createdAt,
        items: order.items.map(item => ({
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          price: item.price,
          selectedSize: item.selectedSize,
          selectedColor: item.selectedColor,
          product: {
            id: item.product.id,
            name: item.product.name,
            images: item.product.images,
            price: item.product.price,
            originalPrice: item.product.originalPrice,
          },
        })),
        payment: order.payment ? {
          id: order.payment.id,
          paymentMethod: order.payment.paymentMethod,
          status: order.payment.status,
          amount: order.payment.amount,
          transactionId: order.payment.transactionId,
          createdAt: order.payment.createdAt,
        } : null,
      })),
    });
  } catch (error) {
    console.error('Get User Orders Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve orders' });
  }
};

export { createOrder, getUserOrders };