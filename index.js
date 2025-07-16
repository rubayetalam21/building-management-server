require('dotenv').config();
const express = require('express')
const cors = require('cors')
const app = express()
const port = process.env.PORT || 5000;
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const serviceAccount = require("./config/firebase-service-account.json");


app.use(cors());
app.use(express.json());


const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.ho2c24q.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;


// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});


const admin = require("firebase-admin");
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});


const verifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).send({ error: 'Unauthorized' });

    const token = authHeader.split(' ')[1];
    try {
        const decoded = await admin.auth().verifyIdToken(token);
        req.user = decoded;
        next();
    } catch (err) {
        return res.status(403).send({ error: 'Forbidden' });
    }
};

const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);


async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();


        const apartmentCollection = client.db('buildingManagement').collection('apartments');
        const agreementCollection = client.db('buildingManagement').collection('agreements');
        const usersCollection = client.db('buildingManagement').collection('users');
        const announcementCollection = client.db('buildingManagement').collection('announcements');
        const couponCollection = client.db('buildingManagement').collection('coupons');
        const paymentCollection = client.db('buildingManagement').collection('payments');


        //Payment Related all API

        app.post('/create-payment-intent', async (req, res) => {
            const { amount } = req.body;

            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount: amount * 100, // amount in cents
                    currency: 'bdt',
                    payment_method_types: ['card'],
                });

                res.send({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });


        app.post('/payments', async (req, res) => {
            const payment = req.body;
            const result = await paymentCollection.insertOne({
                ...payment,
                createdAt: new Date()
            });
            res.send(result);
        });


        app.get('/payments/:email', verifyToken, async (req, res) => {
            const { email } = req.params;
            const payments = await paymentCollection.find({ email }).sort({ createdAt: -1 }).toArray();
            res.send(payments);
        });




        //User Related all APIs

        app.get('/users/:email', async (req, res) => {
            const email = req.params.email;
            const user = await usersCollection.findOne({ email });
            res.send(user || {});
        });

        // GET user role by email
        app.get('/users/role/:email', async (req, res) => {
            const email = req.params.email;
            const user = await usersCollection.findOne({ email });

            if (!user) {
                return res.status(404).send({ message: 'User not found' });
            }

            res.send({ role: user.role });
        });

        // Get all users
        app.get('/users', verifyToken, async (req, res) => {
            const result = await usersCollection.find().toArray();
            res.send(result);
        });

        app.patch('/users/role/:email', async (req, res) => {
            const { email } = req.params;
            const { role } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $set: { role } }
            );

            res.send(result);
        });




        app.post('/users', async (req, res) => {
            const user = req.body;

            if (!user.email || !user.name) {
                return res.status(400).send({ success: false, message: 'Missing fields' });
            }

            const existing = await usersCollection.findOne({ email: user.email });

            if (existing) {
                return res.send({ success: false, message: 'User already exists' });
            }

            user.role = 'user'; // 👈 default role
            user.createdAt = new Date();

            const result = await usersCollection.insertOne(user);
            res.send({ success: true, insertedId: result.insertedId });
        });


        app.patch('/users/:id/role', async (req, res) => {
            const { id } = req.params;
            const { role } = req.body;

            if (!['user', 'member', 'admin'].includes(role)) {
                return res.status(400).send({ success: false, message: 'Invalid role' });
            }

            const result = await usersCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { role } }
            );

            res.send(result);
        });



        //Member Related API

        app.get('/members/profile/:email', async (req, res) => {
            const email = req.params.email;

            try {
                // Find the user document by email
                const user = await client.db('buildingManagement').collection('users').findOne({ email });

                if (!user) {
                    return res.status(404).send({ message: 'User not found' });
                }

                if (user.role !== 'member') {
                    return res.status(403).send({ message: 'User is not a member' });
                }

                // Find agreement info for the user
                const agreement = await client.db('buildingManagement').collection('agreements').findOne({ userEmail: email, status: 'checked' });

                // Compose response
                const profile = {
                    displayName: user.displayName || user.name || '',
                    photoURL: user.photoURL || '',
                    email: user.email,
                    agreementAcceptDate: agreement ? agreement.updatedAt || agreement.createdAt : null,
                    apartmentInfo: agreement
                        ? {
                            floor: agreement.floor || 'N/A',
                            block: agreement.block || 'N/A',
                            roomNo: agreement.apartmentNo || 'N/A',
                        }
                        : {},
                };

                res.send(profile);
            } catch (error) {
                console.error('Error fetching member profile:', error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });


        //Coupon Related all APIs

        // GET all coupons
        app.get('/coupons', async (req, res) => {
            const coupons = await couponCollection.find().toArray();
            res.send(coupons);
        });

        app.get('/coupons/:code', async (req, res) => {
            const { code } = req.params;

            // Match the field name in the database ("couponCode")
            const coupon = await couponCollection.findOne({
                couponCode: { $regex: new RegExp(`^${code}$`, 'i') } // case-insensitive match
            });

            if (!coupon) {
                return res.status(404).json({ message: 'Invalid or expired coupon' });
            }

            res.send({
                code: coupon.couponCode,
                discountPercentage: coupon.discount,
                description: coupon.description,
            });
        });


        // POST a new coupon
        app.post('/coupons', verifyToken, async (req, res) => {
            const { couponCode, discount, description } = req.body;
            if (!couponCode || !discount || !description) {
                return res.status(400).send({ message: 'Missing fields' });
            }

            const result = await couponCollection.insertOne({
                couponCode,
                discount,
                description,
                createdAt: new Date(),
            });

            res.send(result);
        });


        //Coupon availability status
        app.put('/coupons/:id/availability', verifyToken, async (req, res) => {
            const { id } = req.params;
            const { available } = req.body;

            const result = await couponCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { available } }
            );

            res.send(result);
        });


        //Announcement related all APIs

        // POST: Create new announcement (admin only)
        app.post('/announcements', verifyToken, async (req, res) => {
            const { title, description, createdBy } = req.body;

            if (!title || !description || !createdBy) {
                return res.status(400).send({ message: 'Missing fields' });
            }

            const announcement = {
                title,
                description,
                createdBy,
                createdAt: new Date()
            };

            const result = await announcementCollection.insertOne(announcement);
            res.send(result);
        });

        // GET: Get all announcements
        app.get('/announcements', verifyToken, async (req, res) => {
            const result = await announcementCollection.find().sort({ createdAt: -1 }).toArray();
            res.send(result);
        });


        //Apartment related all APIs

        app.get("/apartments", async (req, res) => {
            const page = parseInt(req.query.page) || 1;
            const limit = parseInt(req.query.limit) || 6;
            const skip = (page - 1) * limit;

            // Get filter values from query (use 0 and Infinity as defaults)
            const minRent = parseInt(req.query.minRent) || 0;
            const maxRent = parseInt(req.query.maxRent) || Infinity;

            // Construct MongoDB query
            const query = {
                rent: { $gte: minRent, $lte: maxRent }
            };

            try {
                // Get total count after filtering
                const total = await apartmentCollection.countDocuments(query);

                // Apply pagination on filtered results
                const result = await apartmentCollection.find(query)
                    .skip(skip)
                    .limit(limit)
                    .toArray();

                res.send({
                    apartments: result,
                    totalPages: Math.ceil(total / limit),
                    currentPage: page,
                });
            } catch (error) {
                res.status(500).send({ error: "Failed to fetch apartments" });
            }
        });


        //show available apartments
        app.get('/available-apartments', async (req, res) => {
            try {
                const apartments = await apartmentCollection.find().toArray();
                const agreements = await agreementCollection.find({
                    status: { $in: ["pending", "checked"] }
                }).toArray();

                const unavailableSet = new Set(
                    agreements.map(a => `${a.apartmentNo}-${a.block}-${a.floor}`)
                );

                const availableApartments = apartments.filter(apartment => {
                    const key = `${apartment.apartmentNo}-${apartment.block}-${apartment.floor}`;
                    return !unavailableSet.has(key);
                });

                res.send({
                    count: availableApartments.length,
                    apartments: availableApartments
                });
            } catch (error) {
                res.status(500).send({ message: 'Failed to fetch available apartments', error });
            }
        });





        //Agreement related APIs

        // === POST agreement ===
        app.post("/agreements", verifyToken, async (req, res) => {
            const { userEmail, userName, floor, block, apartmentNo, rent } = req.body;

            if (!userEmail || !userName || !floor || !block || !apartmentNo || !rent) {
                return res.status(400).send({ message: "Missing required fields." });
            }

            // Prevent duplicate agreement
            const existing = await agreementCollection.findOne({ userEmail });
            if (existing) {
                return res.status(400).send({ message: "User already applied for an apartment." });
            }

            const newAgreement = {
                userEmail,
                userName,
                floor,
                block,
                apartmentNo,
                rent,
                status: "pending",
                createdAt: new Date()
            };

            const result = await agreementCollection.insertOne(newAgreement);
            res.send(result);
        });


        app.get('/agreements', verifyToken, async (req, res) => {
            try {
                const agreements = await agreementCollection.find().toArray();
                res.status(200).send({
                    success: true,
                    agreements,
                });
            } catch (error) {
                console.error('Failed to fetch agreements:', error);
                res.status(500).send({
                    success: false,
                    message: 'Internal server error while fetching agreements',
                });
            }
        });


        // PATCH: update agreement status
        app.patch('/agreements/:id', async (req, res) => {
            const { id } = req.params;
            const { status } = req.body;
            const result = await agreementCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { status } }
            );
            res.send(result);
        });


        // GET /agreements/user/:email
        app.get('/agreements/user/:email', verifyToken, async (req, res) => {
            const email = req.params.email;
            const agreement = await agreementCollection.findOne({ userEmail: email, status: 'checked' });
            if (!agreement) return res.status(404).send({ message: 'No agreement found' });
            res.send(agreement);
        });

        //Admin Profile Related all APIs
        app.get('/admin/stats', async (req, res) => {
            try {
                const [
                    totalApartments,
                    agreementApartments,
                    totalUsers,
                    totalMembers
                ] = await Promise.all([
                    apartmentCollection.countDocuments(),

                    agreementCollection.countDocuments({ status: 'checked' }),

                    usersCollection.countDocuments({ role: 'user' }),

                    usersCollection.countDocuments({ role: 'member' }),
                ]);

                const availableApartments = totalApartments - agreementApartments;

                res.send({
                    totalApartments,
                    availableApartments: availableApartments < 0 ? 0 : availableApartments,
                    agreementApartments,
                    totalUsers,
                    totalMembers
                });
            } catch (error) {
                console.error('Error fetching stats:', error);
                res.status(500).send({ message: 'Internal Server Error' });
            }
        });





        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        console.log("Pinged your deployment Building Management. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);



app.get('/', (req, res) => {
    res.send('Building Management server is running')
})

app.listen(port, () => {
    console.log(`Example app listening on port ${port}`)
})