import { PrismaClient } from '@prisma/client';
import validator from 'validator';
import upload, { cleanupTempFiles } from '../middleware/multer.js';
import cloudinary from '../config/cloudinary.js';
import transporter from '../config/transporter.js';

const prisma = new PrismaClient();

const calculateCheckout = async (req, res) => {
  try {
    const { items, shippingFee = 0 } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid or empty items' });
    }

    let subtotal = 0;
    const validatedItems = [];

    for (const item of items) {
      if (!item.productId || !item.quantity || isNaN(item.quantity) || item.quantity < 1 || !item.selectedSize || !item.selectedColor) {
        return res.status(400).json({ success: false, message: 'Invalid item data: productId, quantity, selectedSize, and selectedColor are required' });
      }

      const product = await prisma.product.findUnique({
        where: { id: item.productId },
        select: { price: true, originalPrice: true, availability: true, name: true, images: true, sizes: true, colors: true },
      });

      if (!product || !product.availability) {
        return res.status(404).json({ success: false, message: `Product ${item.productId} not found or unavailable` });
      }

      if (!product.sizes.includes(item.selectedSize)) {
        return res.status(400).json({ success: false, message: `Selected size ${item.selectedSize} not available for product ${item.productId}` });
      }
      if (!product.colors.includes(item.selectedColor)) {
        return res.status(400).json({ success: false, message: `Selected color ${item.selectedColor} not available for product ${item.productId}` });
      }

      const itemPrice = product.price * item.quantity;
      subtotal += itemPrice;

      validatedItems.push({
        productId: item.productId,
        quantity: item.quantity,
        price: product.price,
        originalPrice: product.originalPrice,
        productName: product.name,
        productImages: product.images,
        selectedSize: item.selectedSize,
        selectedColor: item.selectedColor,
      });
    }

    const total = subtotal + shippingFee;

    return res.status(200).json({
      success: true,
      message: 'Checkout calculated successfully',
      subtotal,
      shippingFee,
      total,
      items: validatedItems,
    });
  } catch (error) {
    console.error('Calculate Checkout Error:', error.message, error.stack);
    return res.status(500).json({ success: false, message: 'Failed to calculate checkout' });
  }
};

const processCheckout = async (req, res) => {
  try {
    const { address, city, postCode, country, mobileNumber, saveInfo, items, shippingFee = 0, paymentMethod, onlinePaymentOption } = req.body;
    const userId = req.userId;

    // Validate input (postCode is optional, defaults to "N/A")
    if (!userId || !items || !Array.isArray(items) || items.length === 0 || !address || !city || !country || !mobileNumber) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }
    if (!validator.isMobilePhone(mobileNumber, 'any', { strictMode: false })) {
      return res.status(400).json({ success: false, message: 'Invalid mobile number' });
    }

    const allowedPaymentMethods = ['cod', 'online'];
    if (!allowedPaymentMethods.includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payment method. Choose either "cod" or "online".' });
    }

    // Validate online payment option if paymentMethod is 'online'
    let storedPaymentMethod = paymentMethod;
    if (paymentMethod === 'online') {
      const allowedOnlineOptions = ['JazzCash', 'EasyPaisa', 'BankTransfer'];
      if (!onlinePaymentOption || !allowedOnlineOptions.includes(onlinePaymentOption)) {
        return res.status(400).json({ success: false, message: 'Invalid online payment option. Choose either "JazzCash", "EasyPaisa", or "BankTransfer".' });
      }
      storedPaymentMethod = onlinePaymentOption; // Store the specific online payment option in the database
    }

    // Validate items
    let subtotal = 0;
    const validatedItems = [];
    for (const item of items) {
      if (!item.productId || !item.quantity || isNaN(item.quantity) || item.quantity < 1 || !item.selectedSize || !item.selectedColor) {
        return res.status(400).json({ success: false, message: 'Invalid item data: productId, quantity, selectedSize, and selectedColor are required' });
      }
      const product = await prisma.product.findUnique({
        where: { id: item.productId },
        select: { id: true, price: true, availability: true, name: true, images: true, sizes: true, colors: true },
      });
      if (!product || !product.availability) {
        return res.status(404).json({ success: false, message: `Product ${item.productId} not found or unavailable` });
      }
      if (!product.sizes.includes(item.selectedSize)) {
        return res.status(400).json({ success: false, message: `Selected size ${item.selectedSize} not available for product ${item.productId}` });
      }
      if (!product.colors.includes(item.selectedColor)) {
        return res.status(400).json({ success: false, message: `Selected color ${item.selectedColor} not available for product ${item.productId}` });
      }
      const itemTotal = product.price * item.quantity;
      subtotal += itemTotal;
      validatedItems.push({
        productId: item.productId,
        quantity: item.quantity,
        price: product.price,
        selectedSize: item.selectedSize,
        selectedColor: item.selectedColor,
      });
    }

    const totalPrice = subtotal + shippingFee;

    // Default postCode to "N/A" if empty or not provided
    const finalPostCode = postCode?.trim() || "N/A";

    // If saveInfo is true, update user profile
    let updatedUser = null;
    if (saveInfo) {
      updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          address,
          city,
          postCode: finalPostCode,
          country,
          mobileNumber,
          shippingAddress: `${address}, ${city}, ${finalPostCode}, ${country}`,
        },
        select: {
          id: true,
          name: true,
          lastName: true,
          email: true,
          address: true,
          city: true,
          postCode: true,
          country: true,
          mobileNumber: true,
          shippingAddress: true,
        },
      });
    }

    // Create order
    const order = await prisma.$transaction(async (tx) => {
      const orderData = await tx.order.create({
        data: {
          userId,
          totalPrice,
          shippingAddress: address,
          city,
          postCode: finalPostCode,
          country,
          paymentMethod: storedPaymentMethod,
          shippingFee,
          items: {
            create: validatedItems.map(item => ({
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

      if (paymentMethod === 'online') {
        await tx.payment.create({
          data: {
            orderId: orderData.id,
            paymentMethod: storedPaymentMethod,
            status: 'pending',
            amount: totalPrice,
          },
        });
      }

      // Clear cart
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

    // Prepare email content
    const calculatedSubtotal = subtotal;
    const itemDetails = order.items
      .map(item => `Product: ${item.product.name}, Size: ${item.selectedSize}, Color: ${item.selectedColor}, Quantity: ${item.quantity}, Price: PKR ${item.price.toFixed(2)}`)
      .join('\n');
    
    const emailContent = `
New Order Placed - Order ID: ${order.id}
User Details:
  Name: ${user?.name || 'Unknown'}
  Email: ${user?.email || 'Unknown'}
  Phone Number: ${mobileNumber || 'Not provided'}
  Shipping Address: ${address}, ${city}, ${finalPostCode}, ${country}
Order Details:
${itemDetails}
Total Bill:
  Subtotal: PKR ${calculatedSubtotal.toFixed(2)}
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
            text: `Hello ${user.name},\n\nThank you for your order at VibeChecking!\n\nOrder ID: #${order.id.substring(0, 8)}\n\nShipping Address:\n${address}, ${city}, ${finalPostCode}, ${country}\n\nOrder Items:\n${itemDetails}\n\nOrder Total:\nSubtotal: PKR ${calculatedSubtotal.toFixed(2)}\nShipping Fee: PKR ${order.shippingFee.toFixed(2)}\nTotal: PKR ${order.totalPrice.toFixed(2)}\n\nPayment Method: ${order.paymentMethod}\n\nWe'll contact you soon regarding your order status.\n\nThank you for shopping with VibeChecking!\n\nBest regards,\nVibeChecking Team`,
          });
          console.log('✅ Order confirmation email sent to customer:', user.email);
        }

        // Send email to admin
        await transporter.sendMail({
          from: `"VibeChecking Store" <${process.env.SMTP_USER}>`,
          to: process.env.SENDER_EMAIL,
          subject: `New Order Placed - Order ID: ${order.id}`,
          text: emailContent,
        });
        console.log('✅ Order notification email sent to admin:', process.env.SENDER_EMAIL);
      } catch (emailError) {
        console.error('❌ Failed to send order confirmation emails:', emailError);
      }
    }, 0);

    return res.status(201).json({
      success: true,
      message: 'Checkout processed and order placed successfully',
      order: {
        id: order.id,
        userId: order.userId,
        totalPrice: order.totalPrice,
        status: order.status,
        paymentStatus: order.paymentStatus,
        shippingAddress: order.shippingAddress,
        city: order.city,
        postCode: order.postCode,
        country: order.country,
        paymentMethod: order.paymentMethod,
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
      updatedUser: saveInfo ? {
        id: updatedUser.id,
        name: updatedUser.name,
        lastName: updatedUser.lastName,
        email: updatedUser.email,
        address: updatedUser.address,
        city: updatedUser.city,
        postCode: updatedUser.postCode,
        country: updatedUser.country,
        mobileNumber: updatedUser.mobileNumber,
        shippingAddress: updatedUser.shippingAddress,
      } : null,
    });
  } catch (error) {
    console.error('Process Checkout Error:', error.message, error.stack);
    return res.status(500).json({ success: false, message: 'Failed to process checkout' });
  }
};

const uploadPaymentProof = async (req, res) => {
  try {
    const { orderId } = req.body;
    const file = req.files?.proof?.[0];
    const userId = req.userId;

    if (!orderId || !file) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'Order ID and proof file are required' });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true, payment: true, totalPrice: true },
    });

    if (!order || order.userId !== userId) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(403).json({ success: false, message: 'Unauthorized access or order not found' });
    }

    if (!order.payment) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'No payment associated with this order' });
    }

    if (order.payment.status !== 'pending') {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'Payment is not in pending status' });
    }

    // Upload to Cloudinary
    const uploadResult = await cloudinary.uploader.upload(file.path, {
      folder: 'vibe_checking_store/payment_proofs',
      public_id: `proof_${orderId}_${Date.now()}`,
    });
    await cleanupTempFiles(file.path); // Clean up the temporary file

    const proofUrl = uploadResult.secure_url;

    await prisma.payment.update({
      where: { id: order.payment.id },
      data: { paymentProof: proofUrl },
    });

    return res.status(200).json({
      success: true,
      message: 'Payment proof uploaded successfully. Our team will verify it soon. You will be notified once your payment is verified and your order is confirmed.',
    });
  } catch (error) {
    if (req.files?.proof?.[0]) await cleanupTempFiles(req.files.proof[0].path);
    console.error('Upload Payment Proof Error:', error.message, error.stack);
    return res.status(500).json({ success: false, message: 'Failed to upload payment proof' });
  }
};

const uploadGuestPaymentProof = async (req, res) => {
  try {
    const { orderId, guestEmail } = req.body;
    const file = req.files?.proof?.[0];

    if (!orderId || !guestEmail || !file) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'Order ID, guest email and proof file are required' });
    }

    const guestOrder = await prisma.guestOrder.findUnique({
      where: { id: orderId },
      select: { guestEmail: true, payment: true, totalPrice: true },
    });

    if (!guestOrder || guestOrder.guestEmail !== guestEmail) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(403).json({ success: false, message: 'Unauthorized access or guest order not found' });
    }

    if (!guestOrder.payment) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'No payment associated with this guest order' });
    }

    if (guestOrder.payment.status !== 'pending') {
      if (file) await cleanupTempFiles(file.path);
      return res.status(400).json({ success: false, message: 'Payment is not in pending status' });
    }

    // Upload to Cloudinary
    const uploadResult = await cloudinary.uploader.upload(file.path, {
      folder: 'vibe_checking_store/guest_payment_proofs',
      public_id: `guest_proof_${orderId}_${Date.now()}`,
    });
    await cleanupTempFiles(file.path);

    const proofUrl = uploadResult.secure_url;

    await prisma.guestPayment.update({
      where: { id: guestOrder.payment.id },
      data: { paymentProof: proofUrl },
    });

    return res.status(200).json({
      success: true,
      message: 'Payment proof uploaded successfully. Our team will verify it soon. You will be notified once your payment is verified and your order is confirmed.',
    });
  } catch (error) {
    if (req.files?.proof?.[0]) await cleanupTempFiles(req.files.proof[0].path);
    console.error('Upload Guest Payment Proof Error:', error.message, error.stack);
    return res.status(500).json({ success: false, message: 'Failed to upload guest payment proof' });
  }
};

export { calculateCheckout, processCheckout, uploadPaymentProof, uploadGuestPaymentProof, upload };