const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const userRepository = require("../../db/repositories/userRepository");
const orderRepository = require("../../db/repositories/orderRepository");
const couponRepository = require("../../db/repositories/couponRepository");
const productRepository = require("../../db/repositories/productRepository");
const cartRepository = require("../../db/repositories/cartRepository");
const wishlistRepository = require("../../db/repositories/wishlistRepository");
const { ORDER_STATUSES } = orderRepository;
const { generateToken } = require("../../utils/jwtToken");
const { generateRefreshToken } = require("../../utils/refreshToken");
const config = require("../../config/env");
const { sendEmail } = require("../email-controller/emailController");
const ApiError = require("../../utils/apiError");
const {
  assertObjectId,
  pick,
  requireFields,
  normalizeEmail,
  isEmail,
  parseIntInRange,
} = require("../../utils/helpers");

// Columns that must never be returned to clients.
const SAFE_USER_EXCLUDE = [
  "password",
  "refresh_token",
  "password_reset_token",
  "password_reset_expires",
];
const WRITABLE_USER_FIELDS = ["firstName", "lastName", "email", "mobile"];
const round2 = (value) => Math.round(value * 100) / 100;

const cookieOptions = () => ({
  httpOnly: true,
  secure: config.isProduction,
  sameSite: config.isProduction ? "none" : "lax",
  maxAge: config.refresh_cookie_max_age,
  path: "/",
});

// clearCookie must NOT receive maxAge: Express would recompute a *future*
// expires value and the browser would keep the cookie.
const clearCookieOptions = () => {
  const { maxAge, ...options } = cookieOptions();
  return options;
};

const publicUser = (user) => ({
  _id: user._id,
  firstName: user.firstName,
  lastName: user.lastName,
  email: user.email,
  mobile: user.mobile,
  role: user.role,
  isBlocked: user.isBlocked,
});

const assertSelfOrAdmin = (req, id) => {
  if (String(req.user._id) !== String(id) && req.user.role !== "admin") {
    throw ApiError.forbidden("You can only manage your own account");
  }
};

const assertNonEmptyPassword = (password) => {
  if (typeof password !== "string" || password.length < 6) {
    throw ApiError.badRequest("Password must be at least 6 characters long");
  }
};

const updateUserFields = async (id, payload) => {
  if (Object.keys(payload).length === 0) {
    throw ApiError.badRequest("No updatable fields supplied");
  }
  if (payload.email !== undefined) {
    payload.email = normalizeEmail(payload.email);
    if (!isEmail(payload.email)) throw ApiError.badRequest("Invalid email address");
  }
  const updated = await userRepository.update(id, payload, { select: SAFE_USER_EXCLUDE });
  if (!updated) throw ApiError.notFound("User not found");
  return updated;
};

/** Shared login implementation for users and admins. */
const loginWithPassword = async (req, res, requireAdmin) => {
  requireFields(req.body, ["email", "password"]);
  const email = normalizeEmail(req.body.email);
  const found = await userRepository.findOne({ email });
  if (!found) throw ApiError.unauthorized("Invalid credentials");

  // This MUST be awaited: without await a Promise is truthy and *any*
  // password used to be accepted.
  const matched = await userRepository.isPasswordMatched(found.password, req.body.password);
  if (!matched) throw ApiError.unauthorized("Invalid credentials");
  if (found.isBlocked) throw ApiError.forbidden("This account has been blocked");
  if (requireAdmin && found.role !== "admin") {
    throw ApiError.forbidden("Not Authorised");
  }

  const refreshToken = generateRefreshToken(found._id);
  await userRepository.update(found._id, { refreshToken });
  res.cookie("refreshToken", refreshToken, cookieOptions());
  res.status(200).json({
    ...publicUser(found),
    token: generateToken(found._id),
  });
};

const user = {
  // Register a user (role / isBlocked / wishlist can never be set by a client)
  register: asyncHandler(async (req, res) => {
    requireFields(req.body, ["firstName", "lastName", "email", "mobile", "password"]);
    if (!isEmail(normalizeEmail(req.body.email))) {
      throw ApiError.badRequest("Invalid email address");
    }
    assertNonEmptyPassword(req.body.password);

    const payload = pick(req.body, [...WRITABLE_USER_FIELDS, "password"]);
    payload.email = normalizeEmail(payload.email);
    payload.mobile = String(payload.mobile).trim();

    const existing = await userRepository.existsWithEmailOrMobile(payload.email, payload.mobile);
    if (existing) throw ApiError.conflict("User already exists");

    const newUser = await userRepository.create(payload);
    res.status(201).json(newUser);
  }),

  login: asyncHandler((req, res) => loginWithPassword(req, res, false)),
  Adminlogin: asyncHandler((req, res) => loginWithPassword(req, res, true)),

  // Logout: clear the refresh token in the DB and in the browser
  logout: asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refreshToken;
    if (refreshToken) {
      await userRepository.clearRefreshToken(refreshToken);
    }
    res.clearCookie("refreshToken", clearCookieOptions());
    res.status(204).end();
  }),

  // Issue a new access token from the httpOnly refresh cookie
  handleRefreshToken: asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refreshToken;
    if (!refreshToken) {
      throw ApiError.unauthorized("No Refresh Token in Cookies");
    }
    const found = await userRepository.findOne({ refresh_token: refreshToken });
    if (!found) {
      throw ApiError.forbidden("No refresh token is present in the database");
    }
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, config.jwt_secret);
    } catch {
      throw ApiError.forbidden("There is something wrong with the refresh token");
    }
    // The original forgot to `return` on failure and sent two responses,
    // causing ERR_HTTP_HEADERS_SENT.
    if (String(decoded?.id) !== String(found._id)) {
      throw ApiError.forbidden("There is something wrong with the refresh token");
    }
    const accessToken = generateToken(found._id);
    res.status(200).json({ accessToken, token: accessToken });
  }),

  // Admin only (protected in the router); never expose password hashes
  getAllUsers: asyncHandler(async (req, res) => {
    const users = await userRepository.findAll({ select: SAFE_USER_EXCLUDE });
    res.status(200).json(users);
  }),

  getSingleUser: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    assertSelfOrAdmin(req, id);
    const found = await userRepository.findById(id, { select: SAFE_USER_EXCLUDE });
    if (!found) throw ApiError.notFound("User not found");
    res.status(200).json(found);
  }),

  deleteSingleUser: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    assertSelfOrAdmin(req, id);
    const deleted = await userRepository.remove(id);
    if (!deleted) throw ApiError.notFound("User not found");
    res.status(200).json(deleted);
  }),

  updateUser: asyncHandler(async (req, res) => {
    const updated = await updateUserFields(
      req.user._id,
      pick(req.body, WRITABLE_USER_FIELDS)
    );
    res.status(200).json(updated);
  }),

  // Legacy PUT /api/user/:id now honours the id (self or admin only).
  updateUserById: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    assertSelfOrAdmin(req, id);
    const updated = await updateUserFields(id, pick(req.body, WRITABLE_USER_FIELDS));
    res.status(200).json(updated);
  }),

  // Update the role of the user in :id, not the admin making the request
  updateRole: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    const role = req.body?.role;
    if (!["user", "admin"].includes(role)) {
      throw ApiError.badRequest("role must be either 'user' or 'admin'");
    }
    const updated = await userRepository.update(
      id,
      { role },
      { select: SAFE_USER_EXCLUDE }
    );
    if (!updated) throw ApiError.notFound("User not found");
    res.status(200).json(updated);
  }),

  saveAddress: asyncHandler(async (req, res) => {
    requireFields(req.body, ["address"]);
    const updated = await userRepository.update(
      req.user._id,
      { address: req.body.address },
      { select: SAFE_USER_EXCLUDE }
    );
    if (!updated) throw ApiError.notFound("User not found");
    res.status(200).json(updated);
  }),

  blockUser: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    if (String(id) === String(req.user._id)) {
      throw ApiError.badRequest("You cannot block your own account");
    }
    const blocked = await userRepository.update(id, { isBlocked: true });
    if (!blocked) throw ApiError.notFound("User not found");
    res.status(200).json({ message: "User blocked", user: publicUser(blocked) });
  }),

  unblockUser: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "user id");
    const unblocked = await userRepository.update(id, { isBlocked: false });
    if (!unblocked) throw ApiError.notFound("User not found");
    res.status(200).json({ message: "User unblocked", user: publicUser(unblocked) });
  }),

  updatePassword: asyncHandler(async (req, res) => {
    requireFields(req.body, ["password"]);
    assertNonEmptyPassword(req.body.password);
    const found = await userRepository.findById(req.user._id);
    if (!found) throw ApiError.notFound("User not found");
    if (req.body.currentPassword) {
      const matched = await userRepository.isPasswordMatched(
        found.password,
        req.body.currentPassword
      );
      if (!matched) throw ApiError.unauthorized("Current password is incorrect");
    }
    // The repository hashes the password and stamps password_changed_at.
    await userRepository.update(req.user._id, { password: req.body.password });
    res.status(200).json({ message: "Password updated", user: publicUser(found) });
  }),

  // Forgot password: e-mail the token, never return it in the response
  forgotPasswordToken: asyncHandler(async (req, res) => {
    requireFields(req.body, ["email"]);
    const email = normalizeEmail(req.body.email);
    const success = {
      message: "If an account exists for that email, a reset link has been sent",
    };
    const found = await userRepository.findOne({ email });
    if (!found) return res.status(200).json(success);

    const { resetToken, hashedToken, expires } = userRepository.createPasswordResetToken();
    await userRepository.update(found._id, {
      passwordResetToken: hashedToken,
      passwordResetExpires: expires,
    });
    const baseUrl = config.app_url.replace(/\/+$/, "");
    const resetUrl = `${baseUrl}/reset-password/${encodeURIComponent(resetToken)}`;
    const html =
      `Hi, please follow this link to reset your password. ` +
      `The link expires in 10 minutes. <a href="${resetUrl}">Reset password</a>`;
    await sendEmail({
      to: email,
      subject: "Reset your password",
      html,
      text: `Reset your password (link expires in 10 minutes): ${resetUrl}`,
    });
    if (!config.isProduction) console.info(`[password reset] ${resetUrl}`);
    res.status(200).json(success);
  }),

  resetPassword: asyncHandler(async (req, res) => {
    requireFields(req.body, ["password"]);
    assertNonEmptyPassword(req.body.password);
    const ok = await userRepository.resetPasswordWithToken(
      req.params.token,
      req.body.password
    );
    // The original sent a response here but did not return, then dereferenced
    // `user.password` on null and crashed the process.
    if (!ok) throw ApiError.badRequest("Token expired, please try again later");
    res.status(200).json({ message: "Password reset successful" });
  }),

  // Wishlist is a relational table; return the user with products attached.
  getWishList: asyncHandler(async (req, res) => {
    const found = await userRepository.findById(req.user._id, {
      select: SAFE_USER_EXCLUDE,
    });
    if (!found) throw ApiError.notFound("User not found");
    const wishlist = await wishlistRepository.findProducts(req.user._id);
    res.status(200).json({ ...found, wishlist });
  }),

  // Add/update a cart item. Price is read from the DB, never trusted from the
  // request body, and duplicate items are merged instead of duplicated.
  userCart: asyncHandler(async (req, res) => {
    requireFields(req.body, ["productId", "quantity"]);
    const productId = assertObjectId(req.body.productId, "product id");
    const quantity = parseIntInRange(req.body.quantity, {
      field: "quantity",
      min: 1,
      max: 999,
    });
    const colorId = req.body.color
      ? assertObjectId(req.body.color, "color id")
      : undefined;
    const foundProduct = await productRepository.findById(productId);
    if (!foundProduct) throw ApiError.notFound("Product not found");
    if (Number(foundProduct.quantity) < quantity) {
      throw ApiError.badRequest("Insufficient stock");
    }

    const cartItem = await cartRepository.upsert({
      userId: req.user._id,
      productId,
      colorId,
      price: Number(foundProduct.price),
      quantity,
    });
    res.status(201).json(cartItem);
  }),

  getUserCart: asyncHandler(async (req, res) => {
    // findOne() returned only a single cart line; a cart has many lines.
    const cart = await cartRepository.findByUser(req.user._id);
    res.status(200).json(cart);
  }),

  emptyCart: asyncHandler(async (req, res) => {
    const deletedCount = await cartRepository.removeAllForUser(req.user._id);
    res.status(200).json({ deletedCount, success: true });
  }),

  deleteProductFromCart: asyncHandler(async (req, res) => {
    const cartItemId = assertObjectId(req.params.cartItemId, "cart item id");
    const removed = await cartRepository.removeOne(cartItemId, req.user._id);
    if (!removed) throw ApiError.notFound("Cart item not found");
    res.status(200).json(removed);
  }),

  // `Cart.findOneOne` did not exist and threw on every call
  updateProductQuantityFromCart: asyncHandler(async (req, res) => {
    const cartItemId = assertObjectId(req.params.cartItemId, "cart item id");
    const quantity = parseIntInRange(req.params.newQuantity, {
      field: "newQuantity",
      min: 1,
      max: 999,
    });
    const cartItem = await cartRepository.updateQuantity(
      cartItemId,
      req.user._id,
      quantity
    );
    if (!cartItem) throw ApiError.notFound("Cart item not found");
    res.status(200).json(cartItem);
  }),

  applyCoupon: asyncHandler(async (req, res) => {
    requireFields(req.body, ["coupon"]);
    const name = String(req.body.coupon).trim().toUpperCase();
    const coupon = await couponRepository.findByName(name);
    if (!coupon) throw ApiError.notFound("Coupon not found");
    if (new Date(coupon.expiry).getTime() < Date.now()) {
      throw ApiError.badRequest("This coupon has expired");
    }
    const items = await cartRepository.findPricesByUser(req.user._id);
    const cartTotal = round2(
      items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0)
    );
    if (cartTotal <= 0) throw ApiError.badRequest("Your cart is empty");
    const discountAmount = round2((cartTotal * Number(coupon.discount)) / 100);
    res.status(200).json({
      coupon: coupon.name,
      discount: coupon.discount,
      cartTotal,
      discountAmount,
      totalAfterDiscount: round2(cartTotal - discountAmount),
    });
  }),

  // Create an order with server-side prices and stock checks
  createOrder: asyncHandler(async (req, res) => {
    requireFields(req.body, ["shippingInfo", "orderItems"]);
    const shippingInfo = pick(req.body.shippingInfo, [
      "firstName",
      "lastName",
      "address",
      "city",
      "state",
      "other",
      "pincode",
    ]);
    requireFields(shippingInfo, [
      "firstName",
      "lastName",
      "address",
      "city",
      "state",
      "pincode",
    ]);
    if (!Array.isArray(req.body.orderItems) || req.body.orderItems.length === 0) {
      throw ApiError.badRequest("orderItems must be a non-empty array");
    }

    const quantities = new Map();
    const rawItems = req.body.orderItems.map((item) => {
      const productId = assertObjectId(item.product, "product id");
      const quantity = parseIntInRange(item.quantity, {
        field: "quantity",
        min: 1,
        max: 999,
      });
      quantities.set(productId, (quantities.get(productId) || 0) + quantity);
      return { productId, quantity, color: item.color };
    });

    const products = await productRepository.findByIds([...quantities.keys()]);
    const productMap = new Map(products.map((p) => [String(p._id), p]));
    for (const [productId, quantity] of quantities) {
      const found = productMap.get(productId);
      if (!found) throw ApiError.notFound("Product not found");
      if (Number(found.quantity) < quantity) {
        throw ApiError.badRequest(`Insufficient stock for ${found.title}`);
      }
    }

    const orderItems = rawItems.map((item) => ({
      productId: item.productId,
      ...(item.color ? { colorId: item.color } : {}),
      quantity: item.quantity,
      price: Number(productMap.get(item.productId).price),
    }));
    const totalPrice = round2(
      orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
    );

    let totalPriceAfterDiscount = totalPrice;
    let appliedCoupon;
    if (req.body.coupon) {
      const coupon = await couponRepository.findByName(
        String(req.body.coupon).trim().toUpperCase()
      );
      if (!coupon) throw ApiError.notFound("Coupon not found");
      if (new Date(coupon.expiry).getTime() < Date.now()) {
        throw ApiError.badRequest("This coupon has expired");
      }
      totalPriceAfterDiscount = round2(
        totalPrice - (totalPrice * Number(coupon.discount)) / 100
      );
      appliedCoupon = coupon.name;
    }

    const order = await orderRepository.createOrder(
      {
        userId: req.user._id,
        shippingInfo,
        orderItems,
        totalPrice,
        totalPriceAfterDiscount,
        ...(appliedCoupon ? { coupon: appliedCoupon } : {}),
        paymentInfo: pick(req.body.paymentInfo || {}, [
          "paypalOrderId",
          "paypalPaymentId",
          "razorpayOrderId",
          "razorpayPaymentId",
          "method",
        ]),
      },
      quantities
    );

    res.status(201).json({ order, success: true });
  }),

  getOrders: asyncHandler(async (req, res) => {
    const orders = await orderRepository.findByUser(req.user._id);
    res.status(200).json(orders);
  }),

  getAllOrders: asyncHandler(async (req, res) => {
    const orders = await orderRepository.findAll();
    res.status(200).json(orders);
  }),

  updateOrderStatus: asyncHandler(async (req, res) => {
    const id = assertObjectId(req.params.id, "order id");
    const orderStatus = req.body?.orderStatus;
    if (!ORDER_STATUSES.includes(orderStatus)) {
      throw ApiError.badRequest(
        `orderStatus must be one of: ${ORDER_STATUSES.join(", ")}`
      );
    }
    const updated = await orderRepository.updateStatus(id, orderStatus);
    if (!updated) throw ApiError.notFound("Order not found");
    res.status(200).json(updated);
  }),
};

module.exports = { user };
