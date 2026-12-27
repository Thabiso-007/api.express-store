const crypto = require("crypto");

const { query, withTransaction } = require("../pool");
const { mapRow, mapRows } = require("../mappers");

const ORDER_STATUSES = ["Ordered", "Processing", "Shipped", "Delivered", "Cancelled"];

/**
 * Create an order together with its line items, decrement product stock and
 * clear the user's cart — all inside one transaction so a failure rolls back
 * every write.
 */
const createOrder = async (orderData, stockUpdates) => {
  return withTransaction(async (client) => {
    const orderResult = await client.query(
      `INSERT INTO orders
         (id, user_id, shipping_info, payment_info, total_price,
          total_price_after_discount, coupon, order_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Ordered')
       RETURNING *`,
      [
        orderData.id || crypto.randomUUID(),
        orderData.userId,
        JSON.stringify(orderData.shippingInfo),
        JSON.stringify(orderData.paymentInfo || {}),
        orderData.totalPrice,
        orderData.totalPriceAfterDiscount,
        orderData.coupon ?? null,
      ]
    );
    const order = orderResult.rows[0];

    for (const item of orderData.orderItems) {
      await client.query(
        `INSERT INTO order_items (id, order_id, product_id, color_id, quantity, price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          item.id || crypto.randomUUID(),
          order.id,
          item.productId,
          item.colorId ?? null,
          item.quantity,
          item.price,
        ]
      );
    }

    for (const [productId, quantity] of stockUpdates) {
      await client.query(
        `UPDATE products SET quantity = quantity - $2, sold = sold + $2 WHERE id = $1`,
        [productId, quantity]
      );
    }

    await client.query("DELETE FROM cart_items WHERE user_id = $1", [orderData.userId]);

    return order;
  });
};

/** Fetch an order with its line items and the referenced products. */
const findByIdWithItems = async (id) => {
  const orderResult = await query("SELECT * FROM orders WHERE id = $1", [id]);
  if (!orderResult.rows[0]) return null;
  const order = mapRow(orderResult.rows[0]);

  const itemsResult = await query(
    `SELECT oi.*, p.title, p.slug, p.price AS product_price, p.images, p.category, p.brand
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.created_at`,
    [id]
  );
  order.orderItems = itemsResult.rows.map((row) => ({
    _id: row.id,
    product: {
      _id: row.product_id,
      title: row.title,
      slug: row.slug,
      price: Number(row.product_price),
      images: row.images,
      category: row.category,
      brand: row.brand,
    },
    color: row.color_id,
    quantity: row.quantity,
    price: Number(row.price),
  }));
  return order;
};

/** All orders for a user, newest first, with line items. */
const findByUser = async (userId) => {
  const result = await query(
    "SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC",
    [userId]
  );
  const orders = mapRows(result.rows);
  for (const order of orders) {
    order.orderItems = await findItemsForOrder(order._id);
  }
  return orders;
};

/** All orders (admin view), newest first, with user summary and items. */
const findAll = async () => {
  const result = await query(
    `SELECT o.*, u.first_name, u.last_name, u.email
       FROM orders o
       JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at DESC`
  );
  const orders = result.rows.map((row) => {
    const order = mapRow({
      ...row,
      first_name: row.first_name,
      last_name: row.last_name,
      email: row.email,
    });
    order.user = {
      _id: row.user_id,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
    };
    return order;
  });
  for (const order of orders) {
    order.orderItems = await findItemsForOrder(order._id);
  }
  return orders;
};

const findItemsForOrder = async (orderId) => {
  const result = await query(
    `SELECT oi.*, p.title, p.slug, p.price AS product_price, p.images, p.category, p.brand
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.created_at`,
    [orderId]
  );
  return result.rows.map((row) => ({
    _id: row.id,
    product: {
      _id: row.product_id,
      title: row.title,
      slug: row.slug,
      price: Number(row.product_price),
      images: row.images,
      category: row.category,
      brand: row.brand,
    },
    color: row.color_id,
    quantity: row.quantity,
    price: Number(row.price),
  }));
};

const updateStatus = async (id, orderStatus) => {
  const result = await query(
    `UPDATE orders SET order_status = $2 WHERE id = $1 RETURNING *`,
    [id, orderStatus]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
};

module.exports = {
  ORDER_STATUSES,
  createOrder,
  findByIdWithItems,
  findByUser,
  findAll,
  updateStatus,
};
