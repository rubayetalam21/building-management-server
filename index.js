require('dotenv').config();
const express = require('express')
const cors = require('cors')
const app = express()
const port = process.env.PORT || 5000;
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');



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


async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();


        const apartmentCollection = client.db('buildingManagement').collection('apartments');
        const agreementCollection = client.db('buildingManagement').collection('agreements');
        const usersCollection = client.db('buildingManagement').collection('users');





        app.get("/apartments", async (req, res) => {
            const page = parseInt(req.query.page) || 1;
            const limit = parseInt(req.query.limit) || 6;
            const skip = (page - 1) * limit;

            const total = await apartmentCollection.estimatedDocumentCount();
            const result = await apartmentCollection.find()
                .skip(skip)
                .limit(limit)
                .toArray();

            res.send({
                apartments: result,
                totalPages: Math.ceil(total / limit),
                currentPage: page,
            });
        });


        // === POST agreement ===
        app.post("/agreements", async (req, res) => {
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


        app.get('/agreements', async (req, res) => {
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
        app.patch("/agreements/:id", async (req, res) => {
            const { id } = req.params;
            const { status } = req.body;

            const result = await agreementCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { status } }
            );

            res.send(result);
        });



        // Get all users
        app.get('/users', async (req, res) => {
            const result = await usersCollection.find().toArray();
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




        // Send a ping to confirm a successful connection
        await client.db("admin").command({ ping: 1 });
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