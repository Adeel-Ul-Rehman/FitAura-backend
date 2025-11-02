import { PrismaClient } from "@prisma/client";
import cloudinary from "../config/cloudinary.js";
import fs from "fs/promises";
import upload, { cleanupTempFiles } from "../middleware/multer.js";

const prisma = new PrismaClient();

const addProduct = async (req, res) => {
  try {
    const {
      name,
      description,
      price,
      originalPrice,
      category,
      subCategories,
      brand,
      sizes,
      colors,
      material,
      gender,
      model,
      features,
    } = req.body;
    if (!name || !description || !price || !category || !brand) {
      return res
        .status(400)
        .json({ success: false, message: "Required fields missing" });
    }

    if (name.length > 255)
      return res
        .status(400)
        .json({ success: false, message: "Name too long (max 255 chars)" });
    if (description.length > 1000)
      return res.status(400).json({
        success: false,
        message: "Description too long (max 1000 chars)",
      });
    if (isNaN(price) || parseFloat(price) <= 0)
      return res.status(400).json({ success: false, message: "Invalid price" });
    if (
      originalPrice &&
      (isNaN(originalPrice) || parseFloat(originalPrice) <= 0)
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid original price" });
    }

    const imageFiles = req.files?.images;
    if (!imageFiles || imageFiles.length === 0)
      return res
        .status(400)
        .json({ success: false, message: "At least one image required" });
    if (imageFiles.length > 4)
      return res
        .status(400)
        .json({ success: false, message: "Maximum 4 images allowed" });

    const uploadedImages = [];
    for (const file of imageFiles) {
      const uploadResult = await cloudinary.uploader.upload(file.path, {
        folder: "vibe_checking/products",
        public_id: `product_${name.replace(/\s+/g, "_")}_${Date.now()}`,
      });
      uploadedImages.push(uploadResult.secure_url);
      await fs.unlink(file.path);
    }

    let parsedSizes = [];
    if (sizes) {
      try {
        parsedSizes = typeof sizes === "string" ? JSON.parse(sizes) : sizes;
      } catch (error) {
        parsedSizes = [];
      }
    }

    let parsedColors = [];
    if (colors) {
      try {
        parsedColors = typeof colors === "string" ? JSON.parse(colors) : colors;
      } catch (error) {
        parsedColors = [];
      }
    }

    let parsedFeatures = [];
    if (features) {
      try {
        parsedFeatures =
          typeof features === "string" ? JSON.parse(features) : features;
      } catch (error) {
        parsedFeatures = [];
      }
    }

    let slug = name
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "");
    let uniqueSlug = slug;
    let counter = 1;
    while (await prisma.product.findUnique({ where: { slug: uniqueSlug } })) {
      uniqueSlug = `${slug}-${counter}`;
      counter++;
    }

    const product = await prisma.product.create({
      data: {
        name,
        slug: uniqueSlug,
        description,
        price: parseFloat(price),
        originalPrice: originalPrice ? parseFloat(originalPrice) : null,
        images: uploadedImages,
        category,
        subCategories:
          typeof subCategories === "string" && subCategories.trim() !== ""
            ? JSON.parse(subCategories)
            : Array.isArray(subCategories)
            ? subCategories
            : [],
        brand,
        sizes: parsedSizes,
        colors: parsedColors,
        material: material || null,
        gender: gender || null,
        model: model || null,
        features: parsedFeatures,
        availability: true,
        bestseller: false,
        isNew: false,
      },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });

    return res.status(201).json({
      success: true,
      message: "Product added successfully",
      product,
    });
  } catch (error) {
    if (req.files?.images) {
      for (const file of req.files.images) {
        await fs.unlink(file.path);
      }
    }
    console.error("Add Product Error:", error);
    if (error.code === "P2002") {
      return res
        .status(400)
        .json({ success: false, message: "Product slug already exists" });
    }
    return res
      .status(500)
      .json({ success: false, message: "Failed to add product" });
  }
};

const listProducts = async (req, res) => {
  try {
    const { category, page = 1, limit = 10, search = "" } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const whereClause = {};
    if (category) whereClause.category = category;
    if (search) {
      whereClause.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { brand: { contains: search, mode: "insensitive" } },
        { category: { contains: search, mode: "insensitive" } },
        { subCategories: { hasSome: search.split(",") } }, // Updated to use hasSome for array field
      ];
    }

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where: whereClause,
        orderBy: { createdAt: "desc" },
        skip: skip,
        take: parseInt(limit),
        include: {
          reviews: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  lastName: true,
                  profilePicture: true,
                },
              },
            },
          },
        },
      }),
      prisma.product.count({ where: whereClause }),
    ]);

    const message =
      total === 0
        ? "No products available yet"
        : "Products retrieved successfully";

    return res.status(200).json({
      success: true,
      message,
      products,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (error) {
    console.error("List Products Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to retrieve products" });
  }
};

const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      description,
      price,
      originalPrice,
      category,
      subCategories,
      brand,
      sizes,
      colors,
      material,
      gender,
      model,
      features,
      bestseller,
    } = req.body;

    const existingProduct = await prisma.product.findUnique({ where: { id } });
    if (!existingProduct) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    const updateData = {};
    if (name) updateData.name = name;
    if (description) updateData.description = description;
    if (price) updateData.price = parseFloat(price);
    if (originalPrice !== undefined) {
      updateData.originalPrice = originalPrice
        ? parseFloat(originalPrice)
        : null;
    }
    if (category) updateData.category = category;
    if (subCategories !== undefined) {
      try {
        updateData.subCategories =
          typeof subCategories === "string" && subCategories.trim() !== ""
            ? JSON.parse(subCategories)
            : Array.isArray(subCategories)
            ? subCategories
            : [];
        if (!Array.isArray(updateData.subCategories)) {
          updateData.subCategories = [];
        }
      } catch (error) {
        console.error("SubCategories parsing error:", error);
        return res
          .status(400)
          .json({ success: false, message: "Invalid subCategories format" });
      }
    }
    if (brand) updateData.brand = brand;
    if (sizes !== undefined) {
      try {
        updateData.sizes =
          typeof sizes === "string" && sizes.trim() !== ""
            ? JSON.parse(sizes)
            : Array.isArray(sizes)
            ? sizes
            : [];
        if (!Array.isArray(updateData.sizes)) {
          updateData.sizes = [];
        }
      } catch (error) {
        console.error("Sizes parsing error:", error);
        return res
          .status(400)
          .json({ success: false, message: "Invalid sizes format" });
      }
    }
    if (colors !== undefined) {
      try {
        updateData.colors =
          typeof colors === "string" && colors.trim() !== ""
            ? JSON.parse(colors)
            : Array.isArray(colors)
            ? colors
            : [];
        if (!Array.isArray(updateData.colors)) {
          updateData.colors = [];
        }
      } catch (error) {
        console.error("Colors parsing error:", error);
        return res
          .status(400)
          .json({ success: false, message: "Invalid colors format" });
      }
    }
    if (material !== undefined) updateData.material = material || null;
    if (gender !== undefined) updateData.gender = gender || null;
    if (model !== undefined) updateData.model = model || null;
    if (features !== undefined) {
      try {
        updateData.features =
          typeof features === "string" && features.trim() !== ""
            ? JSON.parse(features)
            : Array.isArray(features)
            ? features
            : [];
        if (!Array.isArray(updateData.features)) {
          updateData.features = [];
        }
      } catch (error) {
        console.error("Features parsing error:", error);
        return res
          .status(400)
          .json({ success: false, message: "Invalid features format" });
      }
    }
    if (bestseller !== undefined)
      updateData.bestseller = bestseller === "true" || bestseller === true;

    if (name) {
      let slug = name
        .toLowerCase()
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9-]/g, "");
      let uniqueSlug = slug;
      let counter = 1;
      while (
        (await prisma.product.findUnique({ where: { slug: uniqueSlug } })) &&
        uniqueSlug !== existingProduct.slug
      ) {
        uniqueSlug = `${slug}-${counter}`;
        counter++;
      }
      updateData.slug = uniqueSlug;
    }

    const imageFiles = req.files?.images;
    if (imageFiles && imageFiles.length > 0) {
      if (imageFiles.length > 4)
        return res
          .status(400)
          .json({ success: false, message: "Maximum 4 images allowed" });

      const uploadedImages = [];
      for (const file of imageFiles) {
        const uploadResult = await cloudinary.uploader.upload(file.path, {
          folder: "vibe_checking/products",
          public_id: `product_${(name || existingProduct.name).replace(
            /\s+/g,
            "_"
          )}_${Date.now()}`,
        });
        uploadedImages.push(uploadResult.secure_url);
        await fs.unlink(file.path);
      }
      updateData.images = uploadedImages;

      // Delete old images
      for (const oldImage of existingProduct.images) {
        try {
          const publicId = oldImage
            .split("/")
            .slice(-2)
            .join("/")
            .split(".")[0];
          await cloudinary.uploader.destroy(publicId);
        } catch (error) {
          console.error("Error deleting old image:", error);
        }
      }
    }

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: updateData,
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Product updated",
      product: updatedProduct,
    });
  } catch (error) {
    if (req.files?.images) {
      for (const file of req.files.images) {
        await fs.unlink(file.path);
      }
    }
    console.error("Update Product Error:", error);
    if (error.code === "P2002") {
      return res
        .status(400)
        .json({ success: false, message: "Product slug already exists" });
    }
    return res
      .status(500)
      .json({ success: false, message: "Failed to update product" });
  }
};

const removeProduct = async (req, res) => {
  try {
    const { id } = req.params;

    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: true,
        wishlistItems: true,
        cartItems: true,
        orderItems: true,
      },
    });

    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });

    await prisma.$transaction(async (tx) => {
      if (product.reviews.length > 0) {
        await tx.review.deleteMany({
          where: { productId: id },
        });
      }

      if (product.wishlistItems.length > 0) {
        await tx.wishlistItem.deleteMany({
          where: { productId: id },
        });
      }

      if (product.cartItems.length > 0) {
        await tx.cartItem.deleteMany({
          where: { productId: id },
        });
      }

      if (product.orderItems.length > 0) {
        await tx.orderItem.deleteMany({
          where: { productId: id },
        });
      }

      for (const image of product.images) {
        try {
          const publicId = image.split("/").slice(-2).join("/").split(".")[0];
          await cloudinary.uploader.destroy(publicId);
        } catch (error) {
          console.error("Error deleting image from Cloudinary:", error);
        }
      }

      await tx.product.delete({ where: { id } });
    });

    return res
      .status(200)
      .json({ success: true, message: "Product removed successfully" });
  } catch (error) {
    console.error("Remove Product Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to remove product" });
  }
};

const singleProduct = async (req, res) => {
  try {
    const { id } = req.params;

    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product retrieved successfully",
      product,
    });
  } catch (error) {
    console.error("Single Product Error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve product",
    });
  }
};

const toggleAvailability = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });
    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: { availability: !product.availability },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Product availability updated successfully",
      product: updatedProduct,
    });
  } catch (error) {
    console.error("Toggle Availability Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to toggle availability" });
  }
};

const toggleIsNewStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });
    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: { isNew: !product.isNew },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Product Is New Status updated successfully",
      product: updatedProduct,
    });
  } catch (error) {
    console.error("Toggle Is New Status Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to toggle Is New Status" });
  }
};

const toggleBestseller = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });
    if (!product)
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: { bestseller: !product.bestseller },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                profilePicture: true,
              },
            },
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Product bestseller status updated successfully",
      product: updatedProduct,
    });
  } catch (error) {
    console.error("Toggle Bestseller Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to toggle bestseller status" });
  }
};

const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      status,
      trackingId,
      shippingMethod,
      estimatedDelivery,
      paymentStatus,
    } = req.body;

    if (!id || !status) {
      return res
        .status(400)
        .json({ success: false, message: "Order ID and status are required" });
    }

    const validStatuses = [
      "pending",
      "confirmed",
      "processing",
      "ready_for_shipment",
      "shipped",
      "out_for_delivery",
      "delivered",
      "cancelled",
      "refunded",
      "partially_refunded",
    ];
    if (!validStatuses.includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid status" });
    }

    // Validate shipping method if provided
    const validShippingMethods = [
      "tcs",
      "leopard",
      "trax",
      "postex",
      "pakistan_post",
      "other",
    ];
    if (shippingMethod && !validShippingMethods.includes(shippingMethod)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid shipping method" });
    }

    // Validate payment status if provided
    const validPaymentStatuses = ["paid", "not_paid", "pending", "failed"];
    if (paymentStatus && !validPaymentStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid payment status" });
    }

    const updateData = { status };
    if (trackingId) updateData.trackingId = trackingId;
    if (shippingMethod) updateData.shippingMethod = shippingMethod;
    if (estimatedDelivery)
      updateData.estimatedDelivery = new Date(estimatedDelivery);
    if (paymentStatus) updateData.paymentStatus = paymentStatus;

    // First check if it's a regular order or guest order
    const regularOrder = await prisma.order.findUnique({ where: { id } });
    const guestOrder = regularOrder ? null : await prisma.guestOrder.findUnique({ where: { id } });
    
    if (!regularOrder && !guestOrder) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    // Start a transaction to update both order and payment
    const updatedOrder = await prisma.$transaction(async (prisma) => {
      if (regularOrder) {
        // Update regular order
        const order = await prisma.order.update({
          where: { id },
          data: updateData,
          include: {
            items: {
              include: {
                product: true,
              },
            },
            user: {
              select: {
                id: true,
                name: true,
                lastName: true,
                email: true,
                mobileNumber: true,
                profilePicture: true,
              },
            },
            payment: true,
          },
        });

        // Update the payment status if provided
        if (paymentStatus && order.payment) {
          await prisma.payment.update({
            where: { orderId: id },
            data: {
              status:
                paymentStatus === "paid"
                  ? "completed"
                  : paymentStatus === "failed"
                  ? "failed"
                  : paymentStatus,
            },
          });
          order.payment.status =
            paymentStatus === "paid"
              ? "completed"
              : paymentStatus === "failed"
              ? "failed"
              : paymentStatus;
        }

        return order;
      } else {
        // Update guest order
        const guestUpdateData = { 
          orderStatus: status,
          ...updateData
        };
        delete guestUpdateData.status; // Remove 'status' as it's 'orderStatus' for guest orders
        
        const order = await prisma.guestOrder.update({
          where: { id },
          data: guestUpdateData,
          include: {
            items: {
              include: {
                product: true,
              },
            },
            payment: true,
          },
        });

        // Update the guest payment status if provided
        if (paymentStatus && order.payment) {
          await prisma.guestPayment.update({
            where: { orderId: id },
            data: {
              status:
                paymentStatus === "paid"
                  ? "completed"
                  : paymentStatus === "failed"
                  ? "failed"
                  : paymentStatus,
            },
          });
          order.payment.status =
            paymentStatus === "paid"
              ? "completed"
              : paymentStatus === "failed"
              ? "failed"
              : paymentStatus;
        }

        return order;
      }
    });

    return res.status(200).json({
      success: true,
      message: "Order status updated",
      order: {
        id: updatedOrder.id,
        userId: updatedOrder.userId,
        totalPrice: updatedOrder.totalPrice,
        status: updatedOrder.status,
        paymentStatus: updatedOrder.paymentStatus,
        shippingAddress: updatedOrder.shippingAddress,
        paymentMethod: updatedOrder.paymentMethod,
        shippingMethod: updatedOrder.shippingMethod,
        trackingId: updatedOrder.trackingId,
        estimatedDelivery: updatedOrder.estimatedDelivery,
        taxes: updatedOrder.taxes,
        shippingFee: updatedOrder.shippingFee,
        createdAt: updatedOrder.createdAt,
        user: updatedOrder.user,
        payment: updatedOrder.payment,
        items: updatedOrder.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          quantity: item.quantity,
          price: item.price,
          product: {
            id: item.product.id,
            name: item.product.name,
            images: item.product.images,
          },
        })),
      },
    });
  } catch (error) {
    console.error("Update Order Status Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to update order status" });
  }
};

const getOrders = async (req, res) => {
  try {
    const { status, paymentStatus } = req.query;
    const whereClause = {};

    if (status) {
      whereClause.status = status;
    }

    if (paymentStatus) {
      whereClause.paymentStatus = paymentStatus;
    }

    // Fetch authenticated user orders
    const userOrders = await prisma.order.findMany({
      where: whereClause,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            lastName: true,
            email: true,
            mobileNumber: true,
            profilePicture: true,
          },
        },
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
      orderBy: { createdAt: "desc" },
    });

    // Fetch guest orders
    const guestOrders = await prisma.guestOrder.findMany({
      where: whereClause,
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
      orderBy: { createdAt: "desc" },
    });

    // Format user orders
    const formattedUserOrders = userOrders.map((order) => ({
      id: order.id,
      orderType: 'user',
      userId: order.userId,
      totalPrice: order.totalPrice,
      status: order.status,
      paymentStatus: order.paymentStatus,
      shippingAddress: order.shippingAddress,
      city: order.city,
      postCode: order.postCode,
      country: order.country,
      paymentMethod: order.paymentMethod,
      shippingMethod: order.shippingMethod,
      trackingId: order.trackingId,
      estimatedDelivery: order.estimatedDelivery,
      taxes: order.taxes,
      shippingFee: order.shippingFee,
      createdAt: order.createdAt,
      user: order.user,
      payment: order.payment,
      items: order.items.map((item) => ({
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
    }));

    // Format guest orders
    const formattedGuestOrders = guestOrders.map((order) => ({
      id: order.id,
      orderType: 'guest',
      guestName: order.guestName,
      guestEmail: order.guestEmail,
      guestPhone: order.guestPhone,
      totalPrice: order.totalPrice,
      status: order.orderStatus,
      paymentStatus: order.paymentStatus,
      shippingAddress: order.shippingAddress,
      city: order.city,
      postCode: order.postCode,
      country: order.country,
      paymentMethod: order.paymentMethod,
      onlinePaymentOption: order.onlinePaymentOption,
      trackingId: order.trackingId,
      estimatedDelivery: order.estimatedDelivery,
      shippingFee: order.shippingFee,
      createdAt: order.createdAt,
      payment: order.payment,
      items: order.items.map((item) => ({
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
    }));

    // Combine and sort all orders by creation date
    const allOrders = [...formattedUserOrders, ...formattedGuestOrders].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );

    const message =
      allOrders.length === 0 ? "No orders available yet" : "Orders retrieved";

    return res.status(200).json({
      success: true,
      message,
      orders: allOrders,
    });
  } catch (error) {
    console.error("Get Orders Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to retrieve orders" });
  }
};

const getOrderStats = async (req, res) => {
  try {
    const [
      totalOrders,
      pendingOrders,
      processingOrders,
      deliveredOrders,
      totalRevenue,
    ] = await Promise.all([
      prisma.order.count(),
      prisma.order.count({ where: { status: "pending" } }),
      prisma.order.count({ where: { status: "processing" } }),
      prisma.order.count({ where: { status: "delivered" } }),
      prisma.order.aggregate({
        _sum: {
          totalPrice: true,
        },
        where: {
          paymentStatus: "paid",
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      stats: {
        totalOrders,
        pendingOrders,
        processingOrders,
        deliveredOrders,
        totalRevenue: totalRevenue._sum.totalPrice || 0,
      },
    });
  } catch (error) {
    console.error("Get Order Stats Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to retrieve order statistics" });
  }
};

const getAllHeroImages = async (req, res) => {
  try {
    const heroImages = await prisma.heroImage.findMany({
      orderBy: { id: "asc" },
    });

    const activeImagesCount = await prisma.heroImage.count({
      where: { isActive: true },
    });

    res.status(200).json({
      success: true,
      data: heroImages,
      activeCount: activeImagesCount,
    });
  } catch (error) {
    console.error("Error fetching all hero images:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch hero images",
    });
  }
};

const addHeroImage = async (req, res) => {
  try {
    const file = req.files?.image?.[0];
    const { altText } = req.body;

    if (!file) {
      return res.status(400).json({
        success: false,
        message: "Image file is required",
      });
    }

    const activeImagesCount = await prisma.heroImage.count({
      where: { isActive: true },
    });

    if (activeImagesCount >= 10) {
      await cleanupTempFiles(file.path);
      return res.status(400).json({
        success: false,
        message:
          "Maximum limit of 10 active hero images reached. Please deactivate some images first.",
      });
    }

    const uploadResult = await cloudinary.uploader.upload(file.path, {
      folder: "vibe_checking/hero_images",
      public_id: `hero_image_${Date.now()}`,
    });
    await cleanupTempFiles(file.path);

    const newHeroImage = await prisma.heroImage.create({
      data: {
        imageUrl: uploadResult.secure_url,
        altText: altText || "",
        isActive: true,
      },
    });

    res.status(201).json({
      success: true,
      message: "Hero image added successfully",
      data: newHeroImage,
    });
  } catch (error) {
    if (req.files?.image?.[0]) await cleanupTempFiles(req.files.image[0].path);
    console.error("Error adding hero image:", error);

    if (error.code === "P2002") {
      return res.status(400).json({
        success: false,
        message: "Image URL already exists",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to add hero image",
    });
  }
};

const updateHeroImage = async (req, res) => {
  try {
    const { id } = req.params;
    const { altText, isActive } = req.body;
    const file = req.files?.image?.[0];

    const existingImage = await prisma.heroImage.findUnique({
      where: { id: parseInt(id) },
    });

    if (!existingImage) {
      if (file) await cleanupTempFiles(file.path);
      return res.status(404).json({
        success: false,
        message: "Hero image not found",
      });
    }

    if (isActive === true && existingImage.isActive === false) {
      const activeImagesCount = await prisma.heroImage.count({
        where: { isActive: true },
      });

      if (activeImagesCount >= 10) {
        if (file) await cleanupTempFiles(file.path);
        return res.status(400).json({
          success: false,
          message:
            "Maximum limit of 10 active hero images reached. Please deactivate some images first.",
        });
      }
    }

    let imageUrl = existingImage.imageUrl;
    if (file) {
      const uploadResult = await cloudinary.uploader.upload(file.path, {
        folder: "vibe_checking/hero_images",
        public_id: `hero_image_${id}_${Date.now()}`,
      });
      await cleanupTempFiles(file.path);
      imageUrl = uploadResult.secure_url;

      try {
        const publicId = existingImage.imageUrl
          .split("/")
          .slice(-2)
          .join("/")
          .split(".")[0];
        await cloudinary.uploader.destroy(publicId);
      } catch (error) {
        console.error("Error deleting old hero image from Cloudinary:", error);
      }
    }

    const updatedHeroImage = await prisma.heroImage.update({
      where: { id: parseInt(id) },
      data: {
        imageUrl,
        altText: altText !== undefined ? altText : existingImage.altText,
        isActive: isActive !== undefined ? isActive : existingImage.isActive,
      },
    });

    res.status(200).json({
      success: true,
      message: "Hero image updated successfully",
      data: updatedHeroImage,
    });
  } catch (error) {
    if (req.files?.image?.[0]) await cleanupTempFiles(req.files.image[0].path);
    console.error("Error updating hero image:", error);

    if (error.code === "P2002") {
      return res.status(400).json({
        success: false,
        message: "Image URL already exists",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to update hero image",
    });
  }
};

const toggleHeroImageAvailability = async (req, res) => {
  try {
    const { id } = req.params;

    const existingImage = await prisma.heroImage.findUnique({
      where: { id: parseInt(id) },
    });

    if (!existingImage) {
      return res.status(404).json({
        success: false,
        message: "Hero image not found",
      });
    }

    if (!existingImage.isActive) {
      const activeImagesCount = await prisma.heroImage.count({
        where: { isActive: true },
      });

      if (activeImagesCount >= 10) {
        return res.status(400).json({
          success: false,
          message:
            "Maximum limit of 10 active hero images reached. Please deactivate some images first.",
        });
      }
    }

    const updatedHeroImage = await prisma.heroImage.update({
      where: { id: parseInt(id) },
      data: {
        isActive: !existingImage.isActive,
      },
    });

    res.status(200).json({
      success: true,
      message: `Hero image ${
        updatedHeroImage.isActive ? "activated" : "deactivated"
      } successfully`,
      data: updatedHeroImage,
    });
  } catch (error) {
    console.error("Error toggling hero image availability:", error);
    res.status(500).json({
      success: false,
      message: "Failed to toggle hero image availability",
    });
  }
};

const deleteHeroImage = async (req, res) => {
  try {
    const { id } = req.params;

    const existingImage = await prisma.heroImage.findUnique({
      where: { id: parseInt(id) },
    });

    if (!existingImage) {
      return res.status(404).json({
        success: false,
        message: "Hero image not found",
      });
    }

    try {
      const publicId = existingImage.imageUrl
        .split("/")
        .slice(-2)
        .join("/")
        .split(".")[0];
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      console.error("Error deleting hero image from Cloudinary:", error);
    }

    await prisma.heroImage.delete({
      where: { id: parseInt(id) },
    });

    res.status(200).json({
      success: true,
      message: "Hero image deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting hero image:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete hero image",
    });
  }
};

const deleteOrder = async (req, res) => {
  try {
    const { id } = req.params;

    // Check if order exists
    const order = await prisma.order.findUnique({
      where: { id }
    });

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Delete the order (cascade will handle items and payment)
    await prisma.order.delete({
      where: { id }
    });

    console.log(`🗑️ Deleted user order ${id} from database (cascade deleted items and payment)`);
    return res.status(200).json({ success: true, message: 'Order deleted successfully from database' });
  } catch (error) {
    console.error('Delete Order Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete order' });
  }
};

const deleteGuestOrder = async (req, res) => {
  try {
    const { id } = req.params;

    // Check if guest order exists
    const guestOrder = await prisma.guestOrder.findUnique({
      where: { id }
    });

    if (!guestOrder) {
      return res.status(404).json({ success: false, message: 'Guest order not found' });
    }

    // Delete the guest order (cascade will handle items and payment)
    await prisma.guestOrder.delete({
      where: { id }
    });

    console.log(`🗑️ Deleted guest order ${id} from database (cascade deleted items and payment)`);
    return res.status(200).json({ success: true, message: 'Guest order deleted successfully from database' });
  } catch (error) {
    console.error('Delete Guest Order Error:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete guest order' });
  }
};

export {
  addProduct,
  listProducts,
  updateProduct,
  removeProduct,
  singleProduct,
  toggleAvailability,
  toggleBestseller,
  updateOrderStatus,
  getOrders,
  getOrderStats,
  getAllHeroImages,
  addHeroImage,
  updateHeroImage,
  deleteHeroImage,
  toggleHeroImageAvailability,
  toggleIsNewStatus,
  deleteOrder,
  deleteGuestOrder
};